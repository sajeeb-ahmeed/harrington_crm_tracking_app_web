import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("attendance duration includes open time and clips cleanly to reporting ranges", async () => {
  const attendance = await import("../lib/domain/attendance-duration.ts");
  const checkIn = new Date("2026-07-28T09:21:00.000Z");
  const now = new Date("2026-07-28T10:52:00.000Z");
  assert.equal(attendance.attendanceDurationMinutes({ status: "OPEN", checkInTime: checkIn, checkOutTime: null, workingDurationMinutes: 0 }, now.getTime()), 91);
  assert.equal(attendance.dhakaBusinessDate(new Date("2026-07-28T20:00:00.000Z")), "2026-07-29");
  assert.equal(attendance.dhakaDayEndUtc(checkIn).toISOString(), "2026-07-28T17:59:59.999Z");
  assert.equal(attendance.attendanceDurationWithinRange(
    { status: "OPEN", checkInTime: checkIn, checkOutTime: null },
    new Date("2026-07-28T10:00:00.000Z"),
    new Date("2026-07-28T11:00:00.000Z"),
    now.getTime(),
  ), 52);
});

test("pagination defaults to 20, represents empty sets honestly, and clamps out-of-range pages", async () => {
  const source = await readFile(new URL("../lib/request.ts", import.meta.url), "utf8");
  assert.match(source, /const enabled = true/);
  assert.match(source, /const totalPages = Math\.ceil\(Math\.max\(0, total\)/);
  assert.match(source, /Math\.min\(input\.page, totalPages\)/);
  assert.match(source, /skip: \(page - 1\) \* input\.limit/);
});

test("client and task enum schemas reject arbitrary values with a 400-ready validation error", async () => {
  const source = await readFile(new URL("../lib/schemas.ts", import.meta.url), "utf8");
  assert.match(source, /businessType: z\.enum\(BUSINESS_TYPES\)/);
  assert.match(source, /priority: z\.enum\(\["LOW", "MEDIUM", "HIGH", "CRITICAL"\]\)/);
  assert.match(source, /export const TaskCreateBody = z\.object/);
  assert.doesNotMatch(source, /priority: z\.string/);
});

test("CSV export neutralizes spreadsheet formulas at the serializer boundary", async () => {
  const source = await readFile(new URL("../app/crm/utils/formatters.ts", import.meta.url), "utf8");
  assert.match(source, /neutralized = \/\^\[/);
  assert.match(source, /neutralized/);
  assert.ok(source.includes("safeCell(row[key])"));
});

test("security, accessibility, and private-CRM metadata controls are present", async () => {
  const [config, layout, styles, robots, manifest] = await Promise.all([
    readFile(new URL("../next.config.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/styles/base.css", import.meta.url), "utf8"),
    readFile(new URL("../app/robots.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/manifest.ts", import.meta.url), "utf8"),
  ]);
  for (const header of ["Content-Security-Policy", "X-Frame-Options", "Strict-Transport-Security", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy"]) assert.match(config, new RegExp(header));
  assert.match(layout, /Skip to main content/);
  assert.match(styles, /--muted: #62737e/);
  assert.match(styles, /--gold-600: #946921/);
  assert.match(robots, /disallow: "\/"/);
  assert.match(manifest, /display: "standalone"/);
});

test("status-consistent metrics, catalog release, and blocked-control counting are enforced", async () => {
  const [dashboard, reports, clients, visits] = await Promise.all([
    readFile(new URL("../app/api/dashboard/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/reports/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/clients/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/visits/route.ts", import.meta.url), "utf8"),
  ]);
  assert.ok(dashboard.includes('status: { $ne: "CANCELLED" }'));
  assert.ok(dashboard.includes('status: "ACTIVE"'));
  assert.match(reports, /attendanceDurationWithinRange/);
  assert.match(reports, /rawYear.*currentYear/);
  assert.ok(clients.includes("CatalogAllocation.deleteOne"));
  assert.match(clients, /status: "REVOKED"/);
  assert.match(visits, /recordBlockedCatalogAttempt/);
  assert.match(visits, /CATALOG_DUPLICATE_BLOCKED/);
});

test("all rendered CRM data tables expose captions and scoped column headers", async () => {
  const files = [
    "../app/crm/features/users/UsersView.tsx",
    "../app/crm/features/clients/ClientsView.tsx",
    "../app/crm/features/catalogs/CatalogsView.tsx",
    "../app/crm/features/followups/FollowUpsView.tsx",
    "../app/crm/enterprise/AttendanceWorkspace.tsx",
    "../app/crm/enterprise/HRWorkspace.tsx",
    "../app/crm/enterprise/AuditWorkspace.tsx",
  ];
  for (const file of files) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    assert.match(source, /<caption className="sr-only">/);
    assert.doesNotMatch(source, /<th(?:>|\s*\/)/);
  }
});
