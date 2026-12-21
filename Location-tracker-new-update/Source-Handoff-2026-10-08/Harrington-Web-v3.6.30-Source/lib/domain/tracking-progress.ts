import { AttendanceSession, TrackingSession, type TrackingSessionRecord } from "@/db/models";

const PROGRESS_FIELDS = [
  "lastLocation", "lastReportedLocation", "lastHeartbeatAt", "lastPersistedAt", "lastPlaceId", "lastQuality",
  "lastZoneId", "lastZoneName", "lastServerReceiptAt",
  "lastSequenceNumber", "contiguousSequenceNumber", "missingSequenceNumbers",
] as const satisfies readonly (keyof TrackingSessionRecord)[];

/**
 * Stores how far a tracking session has come, and nothing else.
 *
 * Writing back the whole record undid a check-out that happened while a large
 * upload was being processed: the session came back as ACTIVE, and the employee
 * could not check in again ("same unique identity already exists").
 */
export async function saveTrackingProgress(tracking: TrackingSessionRecord) {
  const progress = Object.fromEntries(PROGRESS_FIELDS.filter((field) => tracking[field] !== undefined).map((field) => [field, tracking[field]]));
  await TrackingSession.updateOne({ id: tracking.id, employeeId: tracking.employeeId }, { $set: progress });
}

/**
 * An employee has one active tracking session at most. When a new work session
 * starts, anything still marked active is a leftover of a finished one and must
 * not block the check-in.
 */
export async function closeLeftoverTracking(employeeId: string, currentAttendanceId: string, now: Date) {
  const leftovers = await TrackingSession.find({ employeeId, status: "ACTIVE" }).lean<TrackingSessionRecord[]>();
  for (const leftover of leftovers) {
    if (leftover.attendanceSessionId === currentAttendanceId) continue;
    const attendance = await AttendanceSession.findOne({ id: leftover.attendanceSessionId, employeeId }).lean();
    await TrackingSession.updateOne(
      { id: leftover.id, status: "ACTIVE" },
      { $set: { status: "STOPPED", stoppedAt: attendance?.checkOutTime ?? now } },
    );
  }
  return leftovers.length;
}
