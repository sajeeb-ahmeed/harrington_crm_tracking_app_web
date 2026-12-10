import { randomUUID } from "node:crypto";
import { ActivityLog, AttendanceSession, TrackingSession } from "@/db/models";
import { withTransaction } from "@/db/mysql";
import { attendanceBusinessDate, attendanceDayEnd, attendanceDurationMinutes } from "@/lib/domain/attendance-duration";
import { configuredBusinessTimeZone } from "@/lib/domain/business-time";

export async function reconcileOpenAttendanceSessions(now = new Date()): Promise<number> {
  const timeZone = await configuredBusinessTimeZone();
  const today = attendanceBusinessDate(now, timeZone);
  const stale = await AttendanceSession.find({ status: "OPEN", date: { $lt: today } }).lean();
  let closed = 0;
  for (const row of stale) {
    const automaticCheckout = attendanceDayEnd(row.checkInTime, timeZone);
    const duration = attendanceDurationMinutes({ ...row, status: "CLOSED", checkOutTime: automaticCheckout });
    await withTransaction(async (session) => {
      const updated = await AttendanceSession.updateOne(
        { id: row.id, status: "OPEN" },
        { $set: {
          status: "CLOSED",
          checkOutTime: automaticCheckout,
          checkOutLocation: null,
          workingDurationMinutes: duration,
          closureType: "AUTO_CLOSED",
          notes: [row.notes, `Automatically closed at the end of the ${timeZone} business day.`].filter(Boolean).join("\n"),
        } },
        { session },
      );
      if (updated.modifiedCount !== 1) return;
      if (row.trackingSessionId) {
        await TrackingSession.updateOne(
          { id: row.trackingSessionId, status: "ACTIVE" },
          { $set: { status: "STOPPED", stoppedAt: automaticCheckout } },
          { session },
        );
      }
      await ActivityLog.create([{
        id: randomUUID(),
        actorUserId: row.employeeId,
        action: "ATTENDANCE_AUTO_CLOSED",
        entityType: "ATTENDANCE",
        entityId: row.id,
        detail: `Automatically closed an unclosed attendance session after ${duration} minutes at the ${timeZone} business-day boundary.`,
      }], { session });
      closed += 1;
    });
  }
  return closed;
}
