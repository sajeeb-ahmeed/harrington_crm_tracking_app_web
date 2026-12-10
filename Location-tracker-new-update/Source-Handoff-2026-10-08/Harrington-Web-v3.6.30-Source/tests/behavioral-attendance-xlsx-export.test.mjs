import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { inflateRawSync } from "node:zlib";
import { buildAttendanceReview, enumerateAttendanceDates, isAttendanceExportEmployee } from "../lib/domain/attendance-review.ts";
import { createAttendanceReviewWorkbook } from "../lib/domain/attendance-review-workbook.ts";

test("attendance review includes employees with no check-in and excludes Friday by default", () => {
  const dates = enumerateAttendanceDates("2026-09-18", "2026-09-20");
  assert.deepEqual(dates, ["2026-09-19", "2026-09-20"]);
  const report = buildAttendanceReview({
    dates,
    timeZone: "Asia/Dhaka",
    users: [
      { id: "employee-1", employeeId: "H-1001", name: "Employee One", email: "one@example.com", phone: "+8801000000001", createdAt: new Date("2026-01-01T00:00:00Z") },
      { id: "employee-2", employeeId: "H-1002", name: "Employee Two", email: "two@example.com", phone: "+8801000000002", createdAt: new Date("2026-01-01T00:00:00Z") },
    ],
    sessions: [{ employeeId: "employee-2", date: "2026-09-19", checkInTime: new Date("2026-09-19T04:00:00Z"), checkOutTime: new Date("2026-09-19T10:00:00Z"), status: "CLOSED", closureType: "MANUAL" }],
  });
  assert.equal(report.totals.employees, 2);
  assert.equal(report.totals.withoutCheckIn, 1);
  assert.equal(report.employees[0].name, "Employee One");
  assert.equal(report.employees[0].daily["2026-09-19"].status, "NO_CHECK_IN");
  assert.equal(report.employees[1].daily["2026-09-19"].status, "CHECK_IN");
  assert.equal(report.totals.attendanceRate, 0.25);
});

test("attendance export excludes management and QA identities but keeps operational employees", () => {
  const user = (overrides) => ({ id: "u", employeeId: "H-1000", name: "Field Employee", email: "field@example.com", phone: "+8801000000000", createdAt: new Date("2026-01-01T00:00:00Z"), roleKey: "SALES_USER", ...overrides });
  assert.equal(isAttendanceExportEmployee(user({ roleKey: "SUPER_ADMIN" })), false);
  assert.equal(isAttendanceExportEmployee(user({ roleKey: "ADMIN" })), false);
  assert.equal(isAttendanceExportEmployee(user({ roleKey: "HR" })), false);
  assert.equal(isAttendanceExportEmployee(user({ employeeId: "QA-LIVE-01" })), false);
  assert.equal(isAttendanceExportEmployee(user({ name: "Field QA North" })), false);
  assert.equal(isAttendanceExportEmployee(user({ designation: "QA Field Executive" })), false);
  assert.equal(isAttendanceExportEmployee(user({})), true);
});

test("attendance workbook preserves the management matrix, detail, and notes sheets", async () => {
  const report = buildAttendanceReview({
    dates: ["2026-09-19", "2026-09-20"],
    timeZone: "Asia/Dhaka",
    users: [{ id: "employee-1", employeeId: "H-1001", name: "Employee One", email: "one@example.com", phone: "+8801000000001", department: "Sales & Marketing", designation: "Executive Sales", createdAt: new Date("2026-01-01T00:00:00Z") }],
    sessions: [{ employeeId: "employee-1", date: "2026-09-19", checkInTime: new Date("2026-09-19T04:00:00Z"), checkOutTime: null, status: "OPEN" }],
    incidents: [{ employeeId: "employee-1", type: "SYNC_INTERRUPTION", occurrenceCount: 2 }],
  });
  const buffer = await createAttendanceReviewWorkbook({ report, from: "2026-09-19", to: "2026-09-20", generatedAt: new Date("2026-09-20T12:00:00Z"), timeZone: "Asia/Dhaka", includeFriday: false });
  assert.equal(buffer.readUInt32LE(0), 0x04034b50);
  const files = zipEntries(buffer);
  assert.match(files.get("xl/workbook.xml"), /Management Overview/);
  assert.match(files.get("xl/workbook.xml"), /Employee Detail/);
  assert.match(files.get("xl/workbook.xml"), /Session Detail/);
  assert.match(files.get("xl/workbook.xml"), /Notes/);
  const overview = files.get("xl/worksheets/sheet1.xml");
  assert.match(overview, /r="C4" s="10"><v>1<\/v>/);
  assert.match(overview, /r="D9" s="4" t="inlineStr"[^>]*><is><t[^>]*>IN 10:00 · OUT OPEN<\/t>/);
  assert.match(overview, /r="E9" s="5" t="inlineStr"[^>]*><is><t[^>]*>NO CHECK-IN<\/t>/);
  assert.match(overview, /r="H9" s="7"><v>0.5<\/v>/);
  assert.match(files.get("xl/styles.xml"), /numFmtId="10"/);
  assert.match(files.get("xl/worksheets/sheet2.xml"), /Sync interruptions: 2/);
  assert.match(files.get("xl/worksheets/sheet3.xml"), /CHECK-IN \/ CHECK-OUT SESSION DETAIL/);
  assert.match(files.get("xl/worksheets/sheet3.xml"), /OPEN/);
});

function zipEntries(buffer) {
  const files = new Map();
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const filenameSize = buffer.readUInt16LE(offset + 26);
    const extraSize = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + filenameSize + extraSize;
    const name = buffer.subarray(nameStart, nameStart + filenameSize).toString("utf8");
    const payload = buffer.subarray(dataStart, dataStart + compressedSize);
    files.set(name, (method === 8 ? inflateRawSync(payload) : payload).toString("utf8"));
    offset = dataStart + compressedSize;
  }
  return files;
}

test("attendance export route is permission protected and the dashboard exposes a real XLSX download", async () => {
  const [route, workspace] = await Promise.all([
    readFile(new URL("../app/api/attendance/export/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/crm/enterprise/AttendanceWorkspace.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(route, /requirePermission\(actor, PERMISSIONS\.ATTENDANCE_VIEW\)/);
  assert.match(route, /requirePermission\(actor, PERMISSIONS\.REPORTS_EXPORT\)/);
  assert.match(route, /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/);
  assert.match(route, /status: "ACTIVE"/);
  assert.match(route, /filter\(isAttendanceExportEmployee\)/);
  assert.match(workspace, /Download XLSX/);
  assert.match(workspace, /\/api\/attendance\/export/);
});
