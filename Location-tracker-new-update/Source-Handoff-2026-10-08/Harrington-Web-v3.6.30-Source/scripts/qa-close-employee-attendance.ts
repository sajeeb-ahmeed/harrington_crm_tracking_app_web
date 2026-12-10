import { randomUUID } from "node:crypto";
import { AttendanceSession, TrackingSession, User } from "@/db/models";
import { createAccessToken } from "@/lib/tokens";

const base = (process.env.QA_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const employeeId = (process.env.QA_EMPLOYEE_ID || "H-9101").trim();

if (!/^H-910[1-3]$/.test(employeeId)) {
  throw new Error("This QA helper is restricted to H-9101, H-9102, or H-9103.");
}

const user = await User.findOne({ employeeId, status: "ACTIVE" }).lean();
if (!user) throw new Error(`Missing active QA employee ${employeeId}.`);

const attendance = await AttendanceSession.findOne({ employeeId: user.id, status: "OPEN" }).lean();
if (!attendance) {
  console.log(JSON.stringify({ employeeId, alreadyCheckedOut: true }, null, 2));
  process.exit(0);
}
if (!attendance.deviceId) throw new Error(`${employeeId} has no registered attendance device.`);

const tracking = attendance.trackingSessionId
  ? await TrackingSession.findOne({ id: attendance.trackingSessionId, status: "ACTIVE" }).lean()
  : null;
const location = tracking?.lastLocation || attendance.checkInLocation;
if (!location) throw new Error(`${employeeId} has no safe location for QA checkout.`);

const accessToken = await createAccessToken({
  id: user.id,
  email: user.email,
  role: user.roleKey || user.role,
  sessionVersion: user.sessionVersion ?? 0,
});
const response = await fetch(`${base}/api/attendance`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    "X-Client-Platform": "native",
    "X-Harrington-App-Version": "1.1.3",
    "X-Harrington-Build-Number": "7",
    Origin: base,
  },
  body: JSON.stringify({
    action: "CHECK_OUT",
    attendanceSessionId: attendance.id,
    deviceId: attendance.deviceId,
    idempotencyKey: randomUUID(),
    occurredAt: new Date().toISOString(),
    location: {
      latitude: location.latitude,
      longitude: location.longitude,
      accuracy: location.accuracy,
      capturedAt: new Date().toISOString(),
      positionSource: "gps",
      foreground: true,
      reason: "QA device handoff before Android verification",
    },
  }),
});
const payload = await response.json() as { error?: string; attendance?: { id?: string; status?: string } };
if (!response.ok) throw new Error(`QA checkout failed (${response.status}): ${payload.error || JSON.stringify(payload)}`);

console.log(JSON.stringify({ employeeId, attendanceId: payload.attendance?.id, status: payload.attendance?.status }, null, 2));
