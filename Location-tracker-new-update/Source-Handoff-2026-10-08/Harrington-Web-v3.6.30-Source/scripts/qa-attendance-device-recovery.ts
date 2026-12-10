import { randomUUID } from "node:crypto";
import { POST as updateAttendance } from "@/app/api/attendance/route";
import {
  ActivityLog,
  AttendanceSession,
  LocationDevice,
  LocationLog,
  TrackingConsent,
  TrackingSession,
  User,
} from "@/db/models";
import { connectDatabase, databaseHealth, disconnectDatabase } from "@/db/mysql";
import { createAccessToken } from "@/lib/tokens";

const startedAt = new Date();
const suffix = Date.now().toString(36);
const employeeId = randomUUID();
const attendanceId = randomUUID();
const trackingId = randomUUID();
const oldDeviceId = `qa-old-device-${suffix}`;
const newDeviceId = `qa-new-device-${suffix}`;

await connectDatabase();
const health = await databaseHealth();
if (!/(?:^|_)(?:local|qa|test)$/i.test(health.database)) {
  throw new Error("Attendance recovery QA is allowed only on a database whose name ends in _local, _qa, or _test.");
}

try {
  const checkInTime = new Date(Date.now() - 10 * 60_000);
  const location = { latitude: 23.7937, longitude: 90.4066, accuracy: 5, capturedAt: checkInTime };
  await User.create({
    id: employeeId,
    employeeId: `H-QA-${suffix}`,
    name: "Attendance Recovery QA",
    email: `attendance-recovery-${suffix}@qa.local`,
    phone: "",
    normalizedPhone: "",
    location: "Dhaka",
    territory: "QA",
    manager: null,
    designation: "QA Field Officer",
    department: "QA",
    about: "",
    bio: "",
    role: "SALES_USER",
    roleKey: "SALES_USER",
    status: "ACTIVE",
    photoKey: null,
    lastActiveAt: new Date(),
    sessionVersion: 0,
  });
  await LocationDevice.create({
    id: randomUUID(),
    employeeId,
    deviceId: newDeviceId,
    platform: "android",
    appVersion: "1.3.0",
    buildNumber: 15,
    foregroundPermission: true,
    backgroundPermission: true,
    locationServicesEnabled: true,
    lastSeenAt: new Date(),
  });
  await TrackingConsent.create({
    id: randomUUID(),
    employeeId,
    policyVersion: 2,
    status: "ACTIVE",
    consentedAt: new Date(),
    revokedAt: null,
    deviceId: newDeviceId,
    platform: "android",
    foregroundPermission: true,
    backgroundPermission: true,
    locationServicesEnabled: true,
    ip: "127.0.0.1",
    userAgent: "Harrington attendance recovery QA",
  });
  await AttendanceSession.create({
    id: attendanceId,
    employeeId,
    date: checkInTime.toISOString().slice(0, 10),
    checkInTime,
    checkInLocation: location,
    status: "OPEN",
    trackingSessionId: trackingId,
    deviceId: oldDeviceId,
    checkInIdempotencyKey: randomUUID(),
    workingDurationMinutes: 0,
  });
  await TrackingSession.create({
    id: trackingId,
    employeeId,
    attendanceSessionId: attendanceId,
    status: "ACTIVE",
    startedAt: checkInTime,
    intervalSeconds: 5,
    minimumMovementMeters: 25,
    lastLocation: location,
    lastReportedLocation: location,
    lastHeartbeatAt: checkInTime,
    lastPersistedAt: checkInTime,
  });

  const token = await createAccessToken({ id: employeeId, email: `attendance-recovery-${suffix}@qa.local`, role: "SALES_USER", sessionVersion: 0 });
  const response = await updateAttendance(new Request("http://qa.local/api/attendance", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-Client-Platform": "native",
      "X-Harrington-App-Version": "1.3.0",
      "X-Harrington-Build-Number": "15",
    },
    body: JSON.stringify({
      action: "CHECK_IN",
      deviceId: newDeviceId,
      idempotencyKey: randomUUID(),
      location: { latitude: 23.7941, longitude: 90.4070, accuracy: 4, capturedAt: new Date().toISOString(), placeLabel: "QA current position" },
    }),
  }));
  const body = await response.json() as { attendance?: { id?: string; deviceId?: string }; tracking?: { id?: string }; resumed?: boolean; transferred?: boolean; error?: string };
  if (!response.ok) throw new Error(`Recovery request failed (${response.status}): ${body.error || "unknown error"}`);

  const [storedAttendance, openCount, storedTracking, resumePoint] = await Promise.all([
    AttendanceSession.findOne({ id: attendanceId }).lean(),
    AttendanceSession.countDocuments({ employeeId, status: "OPEN" }),
    TrackingSession.findOne({ id: trackingId }).lean(),
    LocationLog.findOne({ employeeId, attendanceSessionId: attendanceId, source: "MANUAL_PING" }).lean(),
  ]);
  if (!body.resumed || !body.transferred) throw new Error("The API did not report an existing-session device transfer.");
  if (body.attendance?.id !== attendanceId || body.tracking?.id !== trackingId) throw new Error("Recovery created or selected a different work session.");
  if (openCount !== 1 || storedAttendance?.deviceId !== newDeviceId) throw new Error("The open attendance session was not atomically transferred to the new device.");
  if (storedTracking?.status !== "ACTIVE" || !resumePoint) throw new Error("Tracking did not remain active with a current recovery checkpoint.");

  console.log(JSON.stringify({
    ok: true,
    suite: "attendance-device-recovery",
    database: health.database,
    checks: {
      sameAttendanceSession: "PASS",
      noDuplicateOpenSession: "PASS",
      registeredDeviceTransferred: "PASS",
      trackingSessionPreserved: "PASS",
      currentCheckpointCaptured: "PASS",
    },
  }, null, 2));
} finally {
  await Promise.all([
    LocationLog.deleteMany({ employeeId }),
    TrackingSession.deleteMany({ employeeId }),
    AttendanceSession.deleteMany({ employeeId }),
    TrackingConsent.deleteMany({ employeeId }),
    LocationDevice.deleteMany({ employeeId }),
    ActivityLog.deleteMany({ actorUserId: employeeId, createdAt: { $gte: startedAt } }),
  ]);
  await User.deleteOne({ id: employeeId });
  await disconnectDatabase();
}
