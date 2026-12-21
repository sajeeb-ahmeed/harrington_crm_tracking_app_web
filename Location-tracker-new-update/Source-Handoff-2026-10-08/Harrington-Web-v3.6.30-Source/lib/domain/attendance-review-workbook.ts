import type { AttendanceReview } from "@/lib/domain/attendance-review";
import { createXlsx, type XlsxCell, type XlsxSheet } from "@/lib/xlsx-writer";

function cell(value: string | number | null, style = 0): XlsxCell { return { value, style }; }
function label(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(`${date}T00:00:00.000Z`));
}
function columnName(value: number): string {
  let result = "";
  for (let column = value; column > 0; column = Math.floor((column - 1) / 26)) result = String.fromCharCode(65 + ((column - 1) % 26)) + result;
  return result;
}

export async function createAttendanceReviewWorkbook(input: {
  report: AttendanceReview;
  from: string;
  to: string;
  generatedAt: Date;
  timeZone: string;
  includeFriday: boolean;
}): Promise<Buffer> {
  const { report } = input;
  const overviewHeaders = ["Serial", "Employee", "Employee ID", ...report.dates.map((date) => label(date, { day: "2-digit", month: "short" })), "Present Days", "Missed Days", "Attendance Rate", "Check-in Sessions", "Management Note"];
  const overviewRows: XlsxCell[][] = [
    [cell("HARRINGTON FIELD ATTENDANCE MANAGEMENT REVIEW", 1)],
    [cell(`${label(input.from, { day: "numeric", month: "long", year: "numeric" })} to ${label(input.to, { day: "numeric", month: "long", year: "numeric" })} · ${report.dates.length} reviewed working day(s) · ${input.timeZone}`, 2)],
    [],
    [cell("Employees Reviewed", 9), cell(null), cell(report.totals.employees, 10), cell("With Check-in Activity", 9), cell(null), cell(report.totals.withCheckIn, 10)],
    [cell("No Check-in in Working Days", 9), cell(null), cell(report.totals.withoutCheckIn, 10), cell("Combined Attendance Rate", 9), cell(null), cell(report.totals.attendanceRate, 7)],
    [],
    [cell("DAY-BY-DAY CHECK-IN STATUS · LOWEST ATTENDANCE FIRST", 8)],
    overviewHeaders.map((value) => cell(value, 3)),
  ];
  for (const [index, employee] of report.employees.entries()) {
    const daily = report.dates.map((date) => {
      const status = employee.daily[date];
      if (status.status === "NOT_ACTIVE") return cell("NOT ACTIVE", 6);
      if (status.status === "CHECK_IN") return cell(status.sessionLines.join("\n"), 4);
      return cell("NO CHECK-IN", 5);
    });
    overviewRows.push([
      cell(index + 1, 10), cell(employee.name || "Unnamed employee", 9), cell(employee.employeeId || "—"), ...daily,
      cell(employee.presentDays, 10), cell(employee.missedDays, 10), cell(employee.attendanceRate, 7), cell(employee.sessionCount, 10), cell(employee.managementNote),
    ]);
  }
  const overviewLastColumn = overviewHeaders.length;
  const overview: XlsxSheet = {
    name: "Management Overview",
    rows: overviewRows,
    widths: overviewHeaders.map((_header, index) => index === 0 ? 8 : index === 1 ? 24 : index === 2 ? 14 : index >= 3 && index < 3 + report.dates.length ? 15 : index === overviewLastColumn - 1 ? 46 : 14),
    merges: [`A1:${columnName(overviewLastColumn)}1`, `A2:${columnName(overviewLastColumn)}2`, "A4:B4", "D4:E4", "A5:B5", "D5:E5", `A7:${columnName(overviewLastColumn)}7`],
    freeze: { row: 8, column: 3 },
    autoFilter: `A8:${columnName(overviewLastColumn)}${Math.max(8, overviewRows.length)}`,
  };

  const detailHeaders = ["Employee", "Employee ID", "Department", "Designation", "Email", "Phone", "Present Days", "Missed Days", "Attendance Rate", "Check-in Sessions", "Last Check-in", "Status / Audit Note"];
  const detailRows: XlsxCell[][] = [
    [cell(`EMPLOYEE ATTENDANCE DETAIL · ${label(input.from, { day: "numeric", month: "short" })}–${label(input.to, { day: "numeric", month: "short", year: "numeric" })}`, 1)],
    [], detailHeaders.map((value) => cell(value, 3)),
    ...report.employees.map((employee) => [
      cell(employee.name || "Unnamed employee", 9), cell(employee.employeeId || "—"), cell(employee.department || "—"), cell(employee.designation || "—"), cell(employee.email || "—"), cell(employee.phone || "—"),
      cell(employee.presentDays, 10), cell(employee.missedDays, 10), cell(employee.attendanceRate, 7), cell(employee.sessionCount, 10), cell(employee.lastCheckIn ? employee.lastCheckIn.toISOString() : "—"), cell(`${employee.lastStatus}. ${employee.auditNote}`),
    ]),
  ];
  const detail: XlsxSheet = { name: "Employee Detail", rows: detailRows, widths: [24, 14, 20, 22, 30, 18, 14, 14, 15, 17, 24, 56], merges: ["A1:L1"], freeze: { row: 3 }, autoFilter: `A3:L${Math.max(3, detailRows.length)}` };

  const sessionHeaders = ["Employee", "Employee ID", "Business Date", "Check In", "Check Out", "Duration", "Session Status", "Closure", "Location Off (min)"];
  const sessionRows: XlsxCell[][] = [
    [cell(`CHECK-IN / CHECK-OUT SESSION DETAIL · ${input.from} to ${input.to}`, 1)],
    [], sessionHeaders.map((value) => cell(value, 3)),
  ];
  for (const employee of report.employees) {
    for (const session of employee.sessions) {
      const end = session.checkOutTime ?? (session.status === "OPEN" ? input.generatedAt : session.checkInTime);
      const minutes = Math.max(0, Math.round((end.getTime() - session.checkInTime.getTime()) / 60_000));
      sessionRows.push([
        cell(employee.name || "Unnamed employee", 9), cell(employee.employeeId || "—"), cell(session.date),
        cell(formatDateTime(session.checkInTime, input.timeZone)), cell(session.checkOutTime ? formatDateTime(session.checkOutTime, input.timeZone) : "OPEN"),
        cell(`${Math.floor(minutes / 60)}h ${minutes % 60}m`), cell(session.status, session.status === "OPEN" ? 5 : 4), cell(session.closureType === "AUTO_CLOSED" ? "AUTO CLOSED" : session.closureType === "DEVICE_SWITCH" ? "DEVICE SWITCH" : session.closureType === "LOCATION_OFF" ? "LOCATION OFF" : session.checkOutTime ? "MANUAL" : "ACTIVE"), cell(session.locationOffMinutes ?? 0, 10),
      ]);
    }
  }
  const sessions: XlsxSheet = { name: "Session Detail", rows: sessionRows, widths: [24, 14, 16, 23, 23, 14, 16, 18, 18], merges: ["A1:I1"], freeze: { row: 3 }, autoFilter: `A3:I${Math.max(3, sessionRows.length)}` };

  const notesData = [
    ["Review window", `${input.from} to ${input.to} (${report.dates.length} reviewed working days).`],
    ["Weekly off-day", input.includeFriday ? "Friday is included by the selected export option." : "Friday is excluded from attendance calculation as the weekly off-day."],
    ["CHECK-IN", "At least one attendance check-in session exists for the employee on that business date."],
    ["NO CHECK-IN", "No attendance check-in session exists for the employee on that eligible business date."],
    ["NOT ACTIVE", "The date is earlier than the employee account creation date and is not counted as missed attendance."],
    ["Ordering", "Employees are sorted by the lowest number of present days first, then check-in session count."],
    ["Authorized scope", "Only active operational employees visible to the exporting administrator are included. Super Admin, Admin, HR, and QA/test accounts are excluded."],
    ["Session detail", "Every attendance session is listed with check-in, check-out, elapsed duration, open/closed status, and automatic/manual closure evidence."],
    ["Location off", "Minutes in which the checked-in phone reported that Location was switched off or not allowed. This time is unverified."],
    ["Generated", `${input.generatedAt.toISOString()} · Business timezone ${input.timeZone}.`],
  ];
  const notes: XlsxSheet = { name: "Notes", rows: [[cell("REPORT NOTES", 1)], [], [cell("Item", 3), cell("Management Interpretation", 3)], ...notesData.map(([name, value]) => [cell(name, 9), cell(value)])], widths: [24, 95], merges: ["A1:B1"], freeze: { row: 3 }, landscape: false };
  return createXlsx([overview, detail, sessions, notes], input.generatedAt);
}

function formatDateTime(value: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", hour12: false, timeZone }).format(value);
}
