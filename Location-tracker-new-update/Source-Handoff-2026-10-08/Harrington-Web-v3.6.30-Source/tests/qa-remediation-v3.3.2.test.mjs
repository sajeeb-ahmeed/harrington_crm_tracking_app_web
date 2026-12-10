import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  attendanceDurationMinutes,
  formatAttendanceDuration,
} from "../lib/domain/attendance-duration.ts";
import {
  operationalIssueCount,
  operationalIssueDestination,
} from "../lib/domain/operational-issues.ts";

test("open attendance uses current elapsed time while closed attendance stays frozen", () => {
  const start = new Date("2026-07-28T08:00:00.000Z");
  const now = new Date("2026-07-28T09:05:30.000Z").getTime();
  assert.equal(attendanceDurationMinutes({ status: "OPEN", checkInTime: start, workingDurationMinutes: 0 }, now), 65);
  assert.equal(formatAttendanceDuration({ status: "OPEN", checkInTime: start }, now), "1h 5m");
  assert.equal(attendanceDurationMinutes({
    status: "CLOSED",
    checkInTime: start,
    checkOutTime: "2026-07-28T08:21:00.000Z",
    workingDurationMinutes: 999,
  }, now), 21);
});

test("one overdue task prevents a clear operational state", () => {
  assert.equal(operationalIssueCount({ overdueTasks: 1, overdueFollowUps: 0, blockedRequests: 0 }), 1);
  assert.equal(operationalIssueDestination({ overdueTasks: 1, overdueFollowUps: 2, blockedRequests: 3 }), "tasks");
  assert.equal(operationalIssueDestination({ overdueTasks: 0, overdueFollowUps: 2, blockedRequests: 3 }), "followups");
  assert.equal(operationalIssueCount({ overdueTasks: 0, overdueFollowUps: 0, blockedRequests: 0 }), 0);
});

test("responsive remediation keeps three enterprise tables in cards on mobile", async () => {
  const [attendance, people, audit, styles] = await Promise.all([
    readFile(new URL("../app/crm/enterprise/AttendanceWorkspace.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/crm/enterprise/HRWorkspace.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/crm/enterprise/AuditWorkspace.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/styles/enterprise.css", import.meta.url), "utf8"),
  ]);
  for (const source of [attendance, people, audit]) {
    assert.match(source, /enterprise-desktop-table/);
    assert.match(source, /enterprise-mobile-cards/);
    assert.match(source, /enterprise-record-card/);
  }
  assert.match(styles, /@media \(max-width: 820px\)/);
  assert.match(styles, /\.responsive-table\.enterprise-desktop-table\s*\{\s*display:\s*none/);
  assert.match(styles, /\.enterprise-mobile-cards\s*\{\s*display:\s*block/);
});

test("dashboard and attendance use the same authorized scope for open sessions", async () => {
  const dashboardRoute = await readFile(new URL("../app/api/dashboard/route.ts", import.meta.url), "utf8");
  assert.match(
    dashboardRoute,
    /AttendanceSession\.countDocuments\(\{\s*employeeId:\s*\{\s*\$in:\s*scopedIds\s*\},\s*status:\s*"OPEN"\s*\}\)/,
  );
  assert.doesNotMatch(
    dashboardRoute,
    /AttendanceSession\.countDocuments\(\{\s*employeeId:\s*\{\s*\$in:\s*fieldIds\s*\},\s*status:\s*"OPEN"\s*\}\)/,
  );
});

test("active personal phone numbers are normalized, rejected on duplicate, and verified", async () => {
  const [usersRoute, registerRoute, models, verification] = await Promise.all([
    readFile(new URL("../app/api/users/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/register/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../db/models/index.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/system-verification/route.ts", import.meta.url), "utf8"),
  ]);
  assert.match(usersRoute, /DUPLICATE_PERSONAL_PHONE/);
  assert.match(usersRoute, /normalizedPhone:\s*phone/);
  assert.match(registerRoute, /DUPLICATE_PERSONAL_PHONE/);
  assert.match(models, /row\.status === "INACTIVE" \? null : row\.normalizedPhone/);
  assert.match(verification, /duplicate-active-user-phone/);
});

test("read-only location audit events are rate-deduplicated", async () => {
  const [auditSource, locationsRoute] = await Promise.all([
    readFile(new URL("../lib/audit.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/locations/route.ts", import.meta.url), "utf8"),
  ]);
  assert.match(auditSource, /dedupeWindowMs/);
  assert.match(auditSource, /createdAt:\s*\{\s*\$gte:/);
  assert.equal((locationsRoute.match(/dedupeWindowMs:\s*5 \* 60_000/g) || []).length, 2);
});
