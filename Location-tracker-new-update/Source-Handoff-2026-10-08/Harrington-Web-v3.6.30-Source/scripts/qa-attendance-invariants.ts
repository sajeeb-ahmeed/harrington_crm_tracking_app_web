// QA ONLY: checks attendance / tracking / location data consistency for the
// QA field users after a load or chaos run. Prints every violation.
//   node --env-file=.env.local --import tsx scripts/qa-attendance-invariants.ts
import { connectDatabase, disconnectDatabase } from "@/db/mysql";
import { AttendanceSession, LocationLog, TrackingSession } from "@/db/models";
import { businessDate } from "@/lib/geo";
import { configuredBusinessTimeZone } from "@/lib/domain/business-time";

await connectDatabase();
const prefix = process.env.QA_USER_PREFIX || "usr-qa-field-";
const timeZone = await configuredBusinessTimeZone();
const violations: string[] = [];
const v = (rule: string, detail: string) => violations.push(`${rule}: ${detail}`);

const since = process.env.QA_SINCE ? new Date(process.env.QA_SINCE).getTime() : 0;
const attendance = (await AttendanceSession.find({}).lean()).filter((row) => String(row.employeeId).startsWith(prefix) && new Date(row.checkInTime).getTime() >= since);
const tracking = (await TrackingSession.find({}).lean()).filter((row) => String(row.employeeId).startsWith(prefix) && new Date(row.startedAt).getTime() >= since);
const trackingById = new Map(tracking.map((row) => [row.id, row]));
const attendanceById = new Map(attendance.map((row) => [row.id, row]));

const byEmployee = new Map<string, typeof attendance>();
for (const row of attendance) byEmployee.set(row.employeeId, [...(byEmployee.get(row.employeeId) || []), row]);

for (const [employeeId, rows] of byEmployee) {
  const open = rows.filter((row) => row.status === "OPEN");
  if (open.length > 1) v("one-open-session", `${employeeId} has ${open.length} OPEN sessions`);
  const activeTracking = tracking.filter((row) => row.employeeId === employeeId && row.status === "ACTIVE");
  if (activeTracking.length > 1) v("one-active-tracking", `${employeeId} has ${activeTracking.length} ACTIVE tracking sessions`);
  // Overlapping sessions for one employee mean double-counted working time.
  const end = (row: (typeof rows)[number]) => (row.checkOutTime ? new Date(row.checkOutTime).getTime() : Number.POSITIVE_INFINITY);
  const sorted = [...rows].sort((a, b) => new Date(a.checkInTime).getTime() - new Date(b.checkInTime).getTime() || end(a) - end(b));
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const prevEnd = prev.checkOutTime ? new Date(prev.checkOutTime).getTime() : Number.POSITIVE_INFINITY;
    if (prevEnd > new Date(sorted[i].checkInTime).getTime() + 1000) {
      v("no-overlap", `${employeeId} session ${prev.id} (${new Date(prev.checkInTime).toISOString()}–${prev.checkOutTime ? new Date(prev.checkOutTime).toISOString() : "OPEN"}) overlaps ${sorted[i].id} (in ${new Date(sorted[i].checkInTime).toISOString()})`);
    }
  }
}

for (const row of attendance) {
  const checkIn = new Date(row.checkInTime).getTime();
  if (!Number.isFinite(checkIn)) v("valid-checkin", `${row.id} has invalid checkInTime`);
  if (checkIn > Date.now() + 60_000) v("checkin-not-future", `${row.id} checkInTime ${new Date(checkIn).toISOString()} is in the future`);
  if (row.date !== businessDate(new Date(row.checkInTime), timeZone)) v("business-date", `${row.id} date ${row.date} != ${businessDate(new Date(row.checkInTime), timeZone)}`);
  const tr = row.trackingSessionId ? trackingById.get(row.trackingSessionId) : null;
  if (row.status === "OPEN") {
    if (row.checkOutTime) v("open-has-no-checkout", `${row.id} OPEN but has checkOutTime`);
    if (!tr) v("open-has-tracking", `${row.id} OPEN with missing tracking ${row.trackingSessionId}`);
    else if (tr.status !== "ACTIVE") v("open-tracking-active", `${row.id} OPEN but tracking ${tr.id} is ${tr.status}`);
    else if (tr.attendanceSessionId !== row.id) v("tracking-link", `${row.id} tracking ${tr.id} points to ${tr.attendanceSessionId}`);
  } else {
    const checkOut = row.checkOutTime ? new Date(row.checkOutTime).getTime() : NaN;
    if (!Number.isFinite(checkOut)) v("closed-has-checkout", `${row.id} CLOSED without checkOutTime`);
    else {
      if (checkOut < checkIn) v("checkout-after-checkin", `${row.id} checkout ${new Date(checkOut).toISOString()} < checkin ${new Date(checkIn).toISOString()}`);
      if (checkOut > Date.now() + 60_000) v("checkout-not-future", `${row.id} checkout in the future`);
      const minutes = Math.round((checkOut - checkIn) / 60_000);
      if (Math.abs((row.workingDurationMinutes ?? 0) - minutes) > 1) v("duration-matches", `${row.id} duration ${row.workingDurationMinutes} vs ${minutes}`);
    }
    if ((row.workingDurationMinutes ?? 0) < 0) v("duration-non-negative", `${row.id} duration ${row.workingDurationMinutes}`);
    if (tr && tr.status === "ACTIVE") v("closed-tracking-stopped", `${row.id} CLOSED but tracking ${tr.id} still ACTIVE`);
  }
}

for (const tr of tracking) {
  const owner = tr.attendanceSessionId ? attendanceById.get(tr.attendanceSessionId) : null;
  if (tr.status === "ACTIVE" && (!owner || owner.status !== "OPEN")) v("active-tracking-has-open-attendance", `${tr.id} ACTIVE but attendance ${tr.attendanceSessionId} is ${owner?.status ?? "missing"}`);
}

// Location points must belong to the session's employee and time window.
const points = (await LocationLog.find({}).lean()).filter((row) => String(row.employeeId).startsWith(prefix) && row.attendanceSessionId
  && new Date((row as { receivedAt?: unknown }).receivedAt as string ?? row.capturedAt as unknown as string).getTime() >= since);
let checkedPoints = 0;
for (const point of points) {
  const owner = attendanceById.get(point.attendanceSessionId as string);
  checkedPoints += 1;
  if (!owner) {
    // Sessions opened before QA_SINCE are not loaded; only a truly absent one is a violation.
    const exists = await AttendanceSession.findOne({ id: point.attendanceSessionId as string }).lean();
    if (!exists) v("point-session-exists", `point ${point.id} -> missing session`);
    continue;
  }
  if (owner.employeeId !== point.employeeId) v("point-owner", `point ${point.id} employee ${point.employeeId} on ${owner.employeeId}'s session`);
  if (point.trackingSessionId && owner.trackingSessionId && point.trackingSessionId !== owner.trackingSessionId) v("point-tracking", `point ${point.id} tracking ${point.trackingSessionId} != ${owner.trackingSessionId}`);
  const at = new Date(point.capturedAt as unknown as string).getTime();
  const start = new Date(owner.checkInTime).getTime() - 5 * 60_000;
  const end = owner.checkOutTime ? new Date(owner.checkOutTime).getTime() + 5 * 60_000 : Date.now() + 5 * 60_000;
  if (at < start || at > end) v("point-in-window", `point ${point.id} at ${new Date(at).toISOString()} outside session ${owner.id}`);
}

console.log(`checked ${attendance.length} sessions, ${tracking.length} tracking sessions, ${checkedPoints} points for ${byEmployee.size} employees`);
const grouped = new Map<string, string[]>();
for (const item of violations) {
  const rule = item.split(":")[0];
  grouped.set(rule, [...(grouped.get(rule) || []), item]);
}
for (const [rule, items] of grouped) {
  console.log(`VIOLATION ${rule} x${items.length}`);
  for (const item of items.slice(0, 4)) console.log(`  ${item}`);
}
console.log(violations.length ? `${violations.length} violations` : "no violations");
await disconnectDatabase();
process.exit(violations.length ? 1 : 0);
