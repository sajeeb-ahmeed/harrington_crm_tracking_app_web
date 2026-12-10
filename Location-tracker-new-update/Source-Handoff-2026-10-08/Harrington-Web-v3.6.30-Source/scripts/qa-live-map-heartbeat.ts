import { randomUUID } from "node:crypto";
import { TrackingSession, User } from "@/db/models";
import { createAccessToken } from "@/lib/tokens";

const base = (process.env.QA_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const employeeIds = ["H-9101", "H-9102", "H-9103"] as const;
const direction = Math.floor(Date.now() / 60_000) % 2 === 0 ? 1 : -1;
const results: Array<Record<string, unknown>> = [];

for (const employeeId of employeeIds) {
  const user = await User.findOne({ employeeId, status: "ACTIVE" }).lean();
  if (!user) throw new Error(`Missing active QA employee ${employeeId}.`);
  const tracking = await TrackingSession.findOne({ employeeId: user.id, status: "ACTIVE" }).lean();
  if (!tracking?.lastLocation) throw new Error(`Missing active tracking session for ${employeeId}.`);
  const attendanceResponse = await fetch(`${base}/api/attendance?page=1&limit=1`, {
    headers: {
      Authorization: `Bearer ${await createAccessToken({ id: user.id, email: user.email, role: user.roleKey || user.role, sessionVersion: user.sessionVersion ?? 0 })}`,
      "X-Client-Platform": "native",
      "X-Harrington-App-Version": "1.1.3",
      "X-Harrington-Build-Number": "7",
    },
  });
  if (!attendanceResponse.ok) throw new Error(`${employeeId} attendance lookup failed (${attendanceResponse.status}).`);
  const attendance = await attendanceResponse.json() as { today: { deviceId: string | null } };
  const deviceId = attendance.today.deviceId;
  if (!deviceId) throw new Error(`${employeeId} has no registered attendance device.`);

  const accessToken = await createAccessToken({ id: user.id, email: user.email, role: user.roleKey || user.role, sessionVersion: user.sessionVersion ?? 0 });
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    "X-Client-Platform": "native",
    "X-Harrington-App-Version": "1.1.3",
    "X-Harrington-Build-Number": "7",
    Origin: base,
  };
  const permission = await fetch(`${base}/api/tracking/consent`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "PERMISSION_STATUS",
      deviceId,
      platform: "android",
      appVersion: "1.1.3",
      buildNumber: 7,
      foregroundPermission: true,
      backgroundPermission: true,
      locationServicesEnabled: true,
      policyVersion: 2,
    }),
  });
  if (!permission.ok) throw new Error(`${employeeId} permission heartbeat failed (${permission.status}).`);

  const latitude = tracking.lastLocation.latitude + direction * 0.00045;
  const longitude = tracking.lastLocation.longitude + direction * 0.00045;
  const batch = await fetch(`${base}/api/locations/batch`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      trackingSessionId: tracking.id,
      deviceId,
      points: [{
        clientPointId: randomUUID(),
        source: "HEARTBEAT",
        location: {
          latitude,
          longitude,
          accuracy: 4,
          capturedAt: new Date().toISOString(),
          positionSource: "gps",
          foreground: false,
          speedMetersPerSecond: 1,
          headingDegrees: direction > 0 ? 45 : 225,
          reason: "Three-user live map QA refresh",
        },
      }],
    }),
  });
  const payload = await batch.json() as { accepted?: number; skipped?: number; rejected?: number; error?: string };
  if (!batch.ok || payload.accepted !== 1) throw new Error(`${employeeId} heartbeat failed (${batch.status}): ${payload.error || JSON.stringify(payload)}`);
  results.push({ employeeId, accepted: payload.accepted, latitude, longitude });
}

console.log(JSON.stringify({ refreshedAt: new Date().toISOString(), results }, null, 2));
