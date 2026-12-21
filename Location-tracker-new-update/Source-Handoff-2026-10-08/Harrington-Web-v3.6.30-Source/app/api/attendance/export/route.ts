import { AttendanceSession, TrackingIncident, User } from "@/db/models";
import { AccessError, getActor, requirePermission } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { buildAttendanceReview, enumerateAttendanceDates, isAttendanceExportEmployee } from "@/lib/domain/attendance-review";
import { locationOffMinutes } from "@/lib/domain/location-off";
import { createAttendanceReviewWorkbook } from "@/lib/domain/attendance-review-workbook";
import { businessBoundary, businessDateInZone, configuredBusinessTimeZone } from "@/lib/domain/business-time";
import { PERMISSIONS, scopedEmployeeIds } from "@/lib/permissions";
import { jsonError } from "@/lib/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CALENDAR_DAYS = 31;

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function validDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

export async function GET(request: Request) {
  try {
    const actor = await getActor(request);
    requirePermission(actor, PERMISSIONS.ATTENDANCE_VIEW);
    requirePermission(actor, PERMISSIONS.REPORTS_EXPORT);
    const timeZone = await configuredBusinessTimeZone();
    const url = new URL(request.url);
    const today = businessDateInZone(new Date(), timeZone);
    const from = url.searchParams.get("from") || shiftDate(today, -6);
    const to = url.searchParams.get("to") || today;
    const includeFriday = url.searchParams.get("includeFriday") === "true";
    if (!validDate(from) || !validDate(to) || from > to) throw new AccessError("Choose a valid attendance date range.", 400);
    const calendarDays = Math.floor((new Date(`${to}T00:00:00.000Z`).getTime() - new Date(`${from}T00:00:00.000Z`).getTime()) / 86_400_000) + 1;
    if (calendarDays > MAX_CALENDAR_DAYS) throw new AccessError(`Attendance exports support up to ${MAX_CALENDAR_DAYS} calendar days.`, 400);
    const dates = enumerateAttendanceDates(from, to, includeFriday);
    if (!dates.length) throw new AccessError("The selected range does not contain a reviewed working day.", 400);

    const scopedIds = await scopedEmployeeIds(actor, { includeInactive: true });
    const rangeStart = businessBoundary(from, false, timeZone);
    const rangeEnd = businessBoundary(to, true, timeZone);
    const [users, sessions, incidents] = await Promise.all([
      User.find({ id: { $in: scopedIds }, status: "ACTIVE" })
        .select("id employeeId name email phone department designation role roleKey createdAt")
        .sort({ name: 1 })
        .lean(),
      AttendanceSession.find({ employeeId: { $in: scopedIds }, date: { $gte: from, $lte: to } })
        .select("employeeId date checkInTime checkOutTime status closureType locationOffSince locationOffSeconds")
        .sort({ checkInTime: 1 })
        .lean()
        .then((rows) => rows.map((row) => ({ ...row, locationOffMinutes: locationOffMinutes(row) }))),
      TrackingIncident.find({
        employeeId: { $in: scopedIds },
        startedAt: { $lte: rangeEnd },
        lastObservedAt: { $gte: rangeStart },
      }).select("employeeId type occurrenceCount").lean(),
    ]);
    const operationalUsers = users.filter(isAttendanceExportEmployee);
    const report = buildAttendanceReview({ users: operationalUsers, sessions, incidents, dates, timeZone });
    const generatedAt = new Date();
    const buffer = await createAttendanceReviewWorkbook({ report, from, to, generatedAt, timeZone, includeFriday });
    await audit({
      actorUserId: actor.id,
      action: "REPORT_EXPORT",
      entityType: "REPORT",
      entityId: "ATTENDANCE_REVIEW_XLSX",
      detail: `Exported attendance review for ${report.totals.employees} operational employee(s) from ${from} through ${to}; management and QA accounts were excluded.`,
      metadata: { from, to, includeFriday, employees: report.totals.employees, workingDays: dates.length, format: "xlsx" },
    });
    const filename = `Harrington_Attendance_Review_${from}_to_${to}.xlsx`;
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return jsonError(error, "Could not export the attendance review.");
  }
}
