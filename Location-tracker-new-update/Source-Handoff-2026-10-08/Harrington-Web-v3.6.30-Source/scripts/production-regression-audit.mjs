import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(path, "utf8");
const checks = [];
const check = async (name, fn) => {
  try { await fn(); checks.push({ name, result: "PASS" }); console.log(`PASS ${name}`); }
  catch (error) { checks.push({ name, result: "FAIL", error: error instanceof Error ? error.message : String(error) }); console.error(`FAIL ${name}: ${checks.at(-1).error}`); }
};

await check("SQL query operators fail closed and support exact array membership", async () => {
  const source = await read("db/sql-model.ts");
  assert.match(source, /case "\$all"/);
  assert.match(source, /Unsupported SQL-model query operator/);
  assert.match(source, /Unsupported SQL-model top-level query operator/);
  assert.doesNotMatch(source, /default:\s*return true/);
});

await check("direct chat verifies exact legacy two-member conversations", async () => {
  const source = await read("app/api/chat/route.ts");
  assert.match(source, /directConversationKey/);
  assert.match(source, /conversation\.memberIds\.length === 2/);
  assert.match(source, /conversation\.memberIds\.includes\(actor\.id\)/);
  assert.match(source, /conversation\.memberIds\.includes\(target\.id\)/);
  assert.doesNotMatch(source, /memberIds:\s*\{\s*\$all/);
});

await check("state-changing SQL compatibility operations lock rows in transactions", async () => {
  const source = await read("db/sql-model.ts");
  assert.match(source, /hasActiveTransaction/);
  assert.match(source, /withTransaction/);
  assert.match(source, /this\.rows\(filter, true\)/);
  assert.match(source, /FOR UPDATE/);
});

await check("location reads use indexed SQL store for live map history reports and employee detail", async () => {
  const [store, locations, reports, details] = await Promise.all([
    read("lib/domain/location-store.ts"), read("app/api/locations/route.ts"), read("app/api/reports/route.ts"), read("app/api/user-details/route.ts"),
  ]);
  assert.match(store, /idx|employee_id|captured_at/);
  assert.match(store, /SELECT COUNT\(\*\)/);
  assert.match(store, /ROW_NUMBER\(\) OVER|current_log\.record_key = \(/);
  assert.match(store, /PARTITION BY employee_id|latest_log\.employee_id = current_log\.employee_id/);
  assert.match(store, /WHERE latest_rank = 1|ORDER BY latest_log\.captured_at DESC[\s\S]*LIMIT 1/);
  assert.match(locations, /latestLocationsForEmployees/);
  assert.match(locations, /countLocationRows/);
  assert.match(locations, /locationRows/);
  assert.match(reports, /countLocationRows/);
  assert.match(details, /loadLocationRows/);
});

await check("live location refreshes are non-overlapping and audit lookups are indexed", async () => {
  const [workspace, schema, model] = await Promise.all([
    read("app/crm/enterprise/LocationWorkspace.tsx"),
    read("db/sql-schema.ts"),
    read("db/sql-model.ts"),
  ]);
  assert.match(workspace, /loadInFlightRef\.current/);
  assert.match(workspace, /initialAuditPendingRef\.current/);
  assert.match(schema, /idx_activity_dedupe/);
  assert.match(model, /this\.modelName === "ActivityLog"/);
  assert.match(model, /event_created_at/);
});

await check("location schema includes tracking-session and route-history indexes", async () => {
  const schema = await read("db/sql-schema.ts");
  assert.match(schema, /tracking_session_id/);
  assert.match(schema, /idx_tracking_captured/);
  assert.match(schema, /idx_emp_captured/);
});

await check("location schema migration is idempotent and avoids repeated legacy full-table normalization", async () => {
  const schema = await read("db/sql-schema.ts");
  assert.match(schema, /const ddlClauses: string\[\] = \[\]/);
  assert.match(schema, /ALTER TABLE crm_location_logs \${ddlClauses\.join/);
  assert.match(schema, /if \(firstApplication\) \{[\s\S]*UPDATE crm_location_logs/);
  const updates = schema.match(/UPDATE crm_location_logs/g) ?? [];
  assert.equal(updates.length, 1);
});

await check("consent policy migration is centralized and narrowly scopes legacy build-5 compatibility", async () => {
  const [resolver, store] = await Promise.all([
    read("lib/domain/location-consent-policy.ts"),
    read("lib/domain/location-consent.ts"),
  ]);
  assert.match(resolver, /LOCATION_CONSENT_VERSION = 2/);
  assert.match(resolver, /LEGACY_LOCATION_APP_VERSION = "1\.1\.1"/);
  assert.match(resolver, /resolveConsentRequirement/);
  assert.match(resolver, /hasExistingLegacyConsent === true/);
  assert.match(resolver, /claimedBuild === null/);
  assert.match(resolver, /LOCATION_CONSENT_LEGACY_ENABLED/);
  assert.match(resolver, /LOCATION_CONSENT_LEGACY_CUTOFF/);
  assert.match(resolver, /LOCATION_CONSENT_LEGACY_ACCEPTED_BEFORE/);
  assert.match(resolver, /malformed_client/);
  assert.match(resolver, /conflicting_client/);
  assert.match(resolver, /effectiveBuild === null/);
  assert.match(store, /metadataConflict/);
  assert.match(store, /requestRelease\.appVersion \|\| bodyVersion/);
  assert.match(store, /storedAppVersion: device\?\.appVersion/);
  assert.match(store, /legacyConsentedAt: legacyConsent\?\.consentedAt/);
});

await check("check-in batch and consent routes share the central consent evaluator", async () => {
  const [attendance, batch, consent] = await Promise.all([
    read("app/api/attendance/route.ts"),
    read("app/api/locations/batch/route.ts"),
    read("app/api/tracking/consent/route.ts"),
  ]);
  assert.match(attendance, /resolveDeviceConsent/);
  assert.match(batch, /resolveDeviceConsent/);
  assert.match(consent, /resolveDeviceConsent/);
  assert.doesNotMatch(batch, /policyVersion:\s*LOCATION_CONSENT_VERSION/);
  assert.match(batch, /Legacy location-consent compatibility used/);
  assert.match(consent, /fresh policy-v1 acceptance is never created/i);
});

await check("mandatory mobile location incidents notify only the affected user and authorized administrators", async () => {
  const [consent, schemas] = await Promise.all([
    read("app/api/tracking/consent/route.ts"),
    read("lib/schemas.ts"),
  ]);
  assert.match(schemas, /incidentDetectedAt/);
  assert.match(schemas, /LOCATION_PERMISSION_REQUIRED/);
  assert.match(consent, /MANDATORY_LOCATION_ACCESS_UNAVAILABLE/);
  assert.match(consent, /role: \{ \$in: \["SUPER_ADMIN", "ADMIN", "HR"\] \}/);
  assert.match(consent, /createNotification\(\{[\s\S]*userId: actor\.id/);
  assert.match(consent, /notifyUsers\(administratorIds/);
  assert.match(consent, /Math\.floor\(detectedAt\.getTime\(\) \/ \(30 \* 60_000\)\)/);
  assert.match(consent, /entityType: "LOCATION_PERMISSION_INCIDENT"/);
  assert.doesNotMatch(consent, /phone/);
});

await check("offline location batching returns per-event dispositions and supports closed-session reconciliation", async () => {
  const source = await read("app/api/locations/batch/route.ts");
  assert.match(source, /acceptedIds/);
  assert.match(source, /skippedPoints/);
  assert.match(source, /rejectedPoints/);
  assert.match(source, /historicalRecovery/);
  assert.match(source, /CLOSED_SESSION_SYNC_WINDOW_MS/);
  assert.match(source, /trackingSessionId.*active attendance session/s);
});

await check("native logout revokes refresh tokens even when access tokens are stale", async () => {
  const source = await read("app/api/local-login/route.ts");
  assert.match(source, /nativeRefreshToken/);
  assert.match(source, /try \{ claims = await verifyAccessToken\(accessToken\); \} catch/);
  assert.match(source, /Refresh-token revocation must not depend on the access token/);
  assert.match(source, /await revokeRefreshToken/);
  assert.match(source, /nativeClient && !cleanupOk \? 503 : 200/);
});

await check("structured request logs redact response authentication cookies", async () => {
  const source = await read("lib/logger.ts");
  assert.match(source, /res\.headers\[\\"set-cookie\\"\]/);
  assert.match(source, /response\.headers\[\\"set-cookie\\"\]/);
});

await check("tracking cadence is fixed at five seconds across the server contract", async () => {
  const [env, attendance, defaults, models] = await Promise.all([
    read("lib/env.ts"), read("app/api/attendance/route.ts"), read("db/enterprise-defaults.ts"), read("db/models/enterprise.ts"),
  ]);
  assert.match(env, /LOCATION_TRACKING_INTERVAL_SECONDS", 5, 5/);
  assert.match(attendance, /LIVE_LOCATION_INTERVAL_SECONDS/);
  assert.match(models, /intervalSeconds: 5/);
  assert.match(defaults, /LOCATION_TRACKING_INTERVAL_SECONDS \|\| 5/);
  assert.doesNotMatch(attendance, /Math\.max\(300/);
  assert.doesNotMatch(defaults, /Math\.max\(300/);
});

await check("chat accepts and safely serves inline MP4 video alongside photos and voice", async () => {
  const [validation, attachments, workspace] = await Promise.all([
    read("lib/file-validation.ts"), read("app/api/chat-attachments/route.ts"), read("app/crm/enterprise/ChatWorkspace.tsx"),
  ]);
  assert.match(validation, /"video\/mp4"/);
  assert.match(validation, /expectedType === "video\/mp4"/);
  assert.match(attachments, /MAX_VIDEO_BYTES/);
  assert.match(attachments, /photos, MP4 videos, PDFs/);
  assert.match(workspace, /<video[\s\S]*controls/);
});

await check("live-map status uses centralized five-second health and recovery states", async () => {
  const [route, telemetry] = await Promise.all([
    read("app/api/locations/route.ts"),
    read("lib/domain/tracking-telemetry.ts"),
  ]);
  assert.match(route, /assessDeviceSync/);
  assert.match(route, /"delayed"/);
  assert.match(route, /"recovering"/);
  assert.match(route, /"offline"/);
  assert.match(telemetry, /ageSeconds > 20/);
  assert.match(telemetry, /ageSeconds > 60/);
  assert.match(telemetry, /state: "RECOVERING"/);
  assert.match(telemetry, /state: "LIVE"/);
});

await check("overnight work-hours are accepted by backend config", async () => {
  const source = await read("app/api/tracking/config/route.ts");
  assert.doesNotMatch(source, /start\s*>?=\s*end/);
  assert.doesNotMatch(source, /start time must be earlier/i);
});

await check("client attendance helpers do not pull the MySQL server stack into browser bundles", async () => {
  const [core, businessTime, attendance, shared] = await Promise.all([
    read("lib/domain/business-time-core.ts"),
    read("lib/domain/business-time.ts"),
    read("lib/domain/attendance-duration.ts"),
    read("app/crm/enterprise/shared.tsx"),
  ]);
  assert.doesNotMatch(core, /@\/db\/|mysql2|node:async_hooks/);
  assert.match(attendance, /@\/lib\/domain\/business-time-core/);
  assert.doesNotMatch(attendance, /@\/lib\/domain\/business-time["']/);
  assert.match(businessTime, /SystemSetting/);
  assert.match(shared, /@\/lib\/domain\/attendance-duration/);
  assert.doesNotMatch(shared, /@\/db\/|mysql2/);
});

await check("configured business timezone drives server date boundaries and hourly labels", async () => {
  const [businessTime, attendance, locations, reports, tasks, auditLogs, checkpoints, performance] = await Promise.all([
    read("lib/domain/business-time.ts"),
    read("app/api/attendance/route.ts"),
    read("app/api/locations/route.ts"),
    read("app/api/reports/route.ts"),
    read("app/api/tasks/route.ts"),
    read("app/api/audit-logs/route.ts"),
    read("lib/domain/checkpoint-tracking.ts"),
    read("app/api/mobile/performance/route.ts"),
  ]);
  assert.match(businessTime, /SystemSetting\.findOne\(\{ key: "system\.timezone" \}\)/);
  assert.match(businessTime, /businessBoundary/);
  assert.match(businessTime, /hourLabelInZone/);
  assert.match(attendance, /configuredBusinessTimeZone/);
  assert.match(locations, /configuredBusinessTimeZone/);
  assert.match(reports, /businessBoundary/);
  assert.match(tasks, /businessBoundary/);
  assert.match(auditLogs, /businessBoundary/);
  assert.match(checkpoints, /hourLabelInZone/);
  assert.match(performance, /configuredBusinessTimeZone/);
  assert.match(performance, /businessDateInZone/);
  assert.match(performance, /businessBoundary/);
  assert.doesNotMatch(performance, /setHours\(/);
});

await check("visit start/end transitions are race-safe", async () => {
  const [models, start, visits] = await Promise.all([
    read("db/models/index.ts"),
    read("app/api/visits/start/route.ts"),
    read("app/api/visits/route.ts"),
  ]);
  assert.match(models, /row\.status === "IN_PROGRESS"/);
  assert.match(start, /ER_DUP_ENTRY/);
  assert.match(start, /in-progress visit was already started/i);
  assert.match(visits, /\{ id, status: "IN_PROGRESS" \}/);
  assert.match(visits, /modifiedCount !== 1/);
  assert.match(visits, /changed while you were submitting/i);
});

await check("dashboard location count uses indexed SQL and web recognizes delayed tracking", async () => {
  const [dashboard, store, map] = await Promise.all([
    read("app/api/dashboard/route.ts"),
    read("lib/domain/location-store.ts"),
    read("app/crm/features/overview/DashboardLiveMap.tsx"),
  ]);
  assert.match(dashboard, /countDistinctLocatedEmployees/);
  assert.doesNotMatch(dashboard, /LocationLog\.distinct/);
  assert.match(store, /COUNT\(DISTINCT employee_id\)/);
  assert.match(map, /"live" \| "delayed" \| "stale"/);
  assert.match(map, /delayed: "Sync delayed"/);
  assert.match(map, /offline: "No recent sync"/);
  assert.match(map, /2 \* 60_000/);
  assert.match(map, /5 \* 60_000/);
});

await check("web date rendering follows configured business timezone", async () => {
  const [dashboard, types, app, shared] = await Promise.all([
    read("app/api/dashboard/route.ts"), read("app/crm/types.ts"), read("app/crm/HarringtonApp.tsx"), read("app/crm/enterprise/shared.tsx"),
  ]);
  assert.match(dashboard, /businessTimeZone = await configuredBusinessTimeZone/);
  assert.match(dashboard, /businessDateInZone/);
  assert.match(types, /businessTimeZone: string/);
  assert.match(app, /setBusinessTimeZone\(nextDashboard\.businessTimeZone\)/);
  assert.match(shared, /displayBusinessTimeZone/);
  assert.doesNotMatch(shared, /\+06:00/);
});

await check("task due-date patch uses configured timezone helper", async () => {
  const source = await read("app/api/tasks/route.ts");
  assert.doesNotMatch(source, /startOfTodayDhaka/);
  assert.match(source, /const timeZone = await configuredBusinessTimeZone\(\)/);
  assert.match(source, /startOfToday\(timeZone\)/);
});

await check("out-of-scope client duplicate detection does not disclose private client identity", async () => {
  const source = await read("app/api/clients/route.ts");
  assert.match(source, /outside your authorized client scope/i);
  assert.match(source, /canViewDuplicate/);
  assert.doesNotMatch(source, /outside your authorized client scope[^\n]*duplicateClientId:/i);
});

await check("system verification requires administrative settings permission", async () => {
  const source = await read("app/api/system-verification/route.ts");
  const getBody = source.slice(source.indexOf("export async function GET"), source.indexOf("export async function POST"));
  assert.match(getBody, /PERMISSIONS\.SETTINGS_MANAGE/);
  assert.doesNotMatch(getBody, /PERMISSIONS\.REPORTS_VIEW/);
});

await check("report year and date boundaries use configured business timezone", async () => {
  const source = await read("app/api/reports/route.ts");
  assert.match(source, /businessDateInZone\(new Date\(\), timeZone\)/);
  assert.match(source, /businessBoundary\(from, false, timeZone\)/);
  assert.doesNotMatch(source, /new Date\(\)\.getFullYear\(\)/);
});

await check("phase 3 performance monitoring is protected, bounded and visible", async () => {
  const [events, health, monitor, server, panel] = await Promise.all([
    read("app/api/performance-events/route.ts"),
    read("app/api/system-health/route.ts"),
    read("lib/domain/performance-monitor.ts"),
    read("server.ts"),
    read("app/crm/enterprise/SystemHealthCenter.tsx"),
  ]);
  assert.match(events, /getActor\(request\)/);
  assert.match(events, /length > 50/);
  assert.match(health, /AUDIT_LOGS_VIEW/);
  assert.match(monitor, /MAX_API_SAMPLES = 4_000/);
  assert.match(monitor, /sanitizeMetadata/);
  assert.match(server, /observeApiRequest/);
  assert.match(server, /observeDatabaseProbe/);
  assert.match(panel, /Slowest endpoints/);
  assert.match(panel, /Recent client failures/);
});

const failed = checks.filter((item) => item.result === "FAIL");
console.log(JSON.stringify({ audit: "Harrington production regression audit", passCount: checks.length - failed.length, failureCount: failed.length, result: failed.length ? "FAIL" : "PASS", failures: failed }, null, 2));
if (failed.length) process.exitCode = 1;
