import { randomUUID } from "node:crypto";
import { ActivityLog, AttendanceSession, SystemSetting, TrackingSession, User, type AttendanceSessionRecord, type LocationDeviceRecord } from "@/db/models";
import { withTransaction } from "@/db/mysql";
import { attendanceDurationMinutes } from "@/lib/domain/attendance-duration";
import { configuredBusinessTimeZone } from "@/lib/domain/business-time";
import { createNotification, notifyUsers } from "@/lib/notify";
import { emitRealtime } from "@/lib/realtime";

export const LOCATION_OFF_ACTIONS = ["ALERT", "CHECK_OUT"] as const;
export type LocationOffAction = (typeof LOCATION_OFF_ACTIONS)[number];

type OffSession = Pick<AttendanceSessionRecord, "checkInTime" | "checkOutTime" | "locationOffSince" | "locationOffSeconds">;

const seconds = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 1_000));

/** Time a checked-in phone could not be located, including an interruption that is still going on. */
export function locationOffMinutes(session: OffSession, now = new Date()) {
  const end = session.checkOutTime ? new Date(session.checkOutTime) : now;
  const open = session.locationOffSince ? seconds(new Date(session.locationOffSince), end) : 0;
  return Math.round(((session.locationOffSeconds ?? 0) + open) / 60);
}

/**
 * Where the interruption began. The phone knows this better than the server,
 * which may hear of it late, but its clock can be wrong: never accept a time
 * before check-in or in the future.
 */
export function locationOffStart(reported: string | null | undefined, checkInTime: Date, now: Date) {
  const value = reported ? new Date(reported).getTime() : Number.NaN;
  if (!Number.isFinite(value)) return now;
  return new Date(Math.min(now.getTime(), Math.max(new Date(checkInTime).getTime(), value)));
}

/** Keeps the session's running total of Location-off time. Called for every device-health report. */
export async function trackLocationOff(input: {
  attendance: AttendanceSessionRecord;
  blocked: boolean;
  reportedSince?: string | null;
  now: Date;
}) {
  const { attendance, blocked, now } = input;
  const since = attendance.locationOffSince ? new Date(attendance.locationOffSince) : null;
  if (blocked && !since) {
    await AttendanceSession.updateOne({ id: attendance.id, status: "OPEN" }, { $set: {
      locationOffSince: locationOffStart(input.reportedSince, attendance.checkInTime, now),
      locationOffCount: (attendance.locationOffCount ?? 0) + 1,
    } });
  } else if (!blocked && since) {
    await AttendanceSession.updateOne({ id: attendance.id, status: "OPEN" }, { $set: {
      locationOffSince: null,
      locationOffSeconds: (attendance.locationOffSeconds ?? 0) + seconds(since, now),
    } });
  }
}

export async function locationOffAction(): Promise<LocationOffAction> {
  const row = await SystemSetting.findOne({ key: "attendance.location_off_action" }).lean();
  return row?.value === "ALERT" ? "ALERT" : "CHECK_OUT";
}

/**
 * The company rule: five reminders on the phone, five minutes apart, then
 * check-out. The phone counts them and reports when the last one has run out.
 *
 * A phone that has gone silent, for example without internet, may already have
 * Location back on without being able to say so. Nobody is checked out on old
 * evidence: the phone itself must still be reporting that Location is off.
 */
export function mustCheckOut(input: {
  since: Date | string | null | undefined;
  device: Pick<LocationDeviceRecord, "locationServicesEnabled" | "foregroundPermission" | "locationOffExpired" | "lastHealthAt"> | null | undefined;
  now: Date;
}) {
  const { since, device, now } = input;
  if (!since || !device?.locationOffExpired || !device.lastHealthAt) return false;
  if (device.locationServicesEnabled && device.foregroundPermission) return false;
  return seconds(new Date(device.lastHealthAt), now) <= 150;
}

const clock = (value: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(value);

/** Ends the work session of a phone whose reminders have run out. Returns whether it did. */
export async function enforceLocationOff(input: {
  attendance: AttendanceSessionRecord;
  device: LocationDeviceRecord | null | undefined;
  administratorIds: string[];
  now: Date;
}): Promise<boolean> {
  const { attendance, device, now } = input;
  if (!mustCheckOut({ since: attendance.locationOffSince, device, now })) return false;
  if (await locationOffAction() !== "CHECK_OUT") return false;

  const since = new Date(attendance.locationOffSince!);
  const entityId = `${attendance.id}:${since.toISOString()}`;
  const timeZone = await configuredBusinessTimeZone();
  const user = await User.findOne({ id: attendance.employeeId }).select("name").lean<{ name: string } | null>();
  const name = user?.name || "An employee";
  const admins = input.administratorIds.filter((id) => id !== attendance.employeeId);

  // Working time ends when Location went off, not when the reminders ran out.
  const duration = attendanceDurationMinutes({ ...attendance, status: "CLOSED", checkOutTime: since });
  const closed = await withTransaction(async (session) => {
    const updated = await AttendanceSession.updateOne(
      { id: attendance.id, status: "OPEN" },
      { $set: {
        status: "CLOSED", checkOutTime: since, checkOutLocation: null, workingDurationMinutes: duration,
        closureType: "LOCATION_OFF", locationOffSince: null,
        notes: [attendance.notes, "Checked out automatically: phone Location stayed off after 5 reminders."].filter(Boolean).join("\n"),
      } },
      { session },
    );
    if (updated.modifiedCount !== 1) return false;
    if (attendance.trackingSessionId) {
      await TrackingSession.updateOne({ id: attendance.trackingSessionId, status: "ACTIVE" }, { $set: { status: "STOPPED", stoppedAt: since } }, { session });
    }
    await ActivityLog.create([{
      id: randomUUID(), actorUserId: attendance.employeeId, action: "ATTENDANCE_LOCATION_OFF_CHECK_OUT",
      entityType: "ATTENDANCE", entityId: attendance.id,
      detail: `Checked out automatically after phone Location stayed off through 5 reminders. Work recorded until ${since.toISOString()} (${duration} minutes).`,
    }], { session });
    return true;
  });
  if (!closed) return false;

  emitRealtime("attendance:update", { employeeId: attendance.employeeId, action: "CHECK_OUT", reason: "LOCATION_OFF", attendanceSessionId: attendance.id, deviceId: attendance.deviceId ?? null }, [`attendance:${attendance.employeeId}`]);
  emitRealtime("work-session:ended", { reason: "LOCATION_OFF", attendanceSessionId: attendance.id, deviceId: attendance.deviceId ?? null }, [`user:${attendance.employeeId}`]);
  const shared = { type: "LOCATION_OFF_CHECK_OUT", priority: "HIGH" as const, entityType: "LOCATION_OFF_CHECK_OUT", entityId };
  await createNotification({ ...shared, userId: attendance.employeeId, title: "You were checked out", message: `Location stayed off after 5 reminders, so your work session ended at ${clock(since, timeZone)}. Turn on Location and check in again.` });
  if (admins.length) {
    await notifyUsers(admins, { ...shared, title: `${name} was checked out`, message: `${name}'s phone Location stayed off after 5 reminders. The work session ended at ${clock(since, timeZone)}.`, actionUrl: `/?view=attendance&employeeId=${encodeURIComponent(attendance.employeeId)}` });
  }
  return true;
}
