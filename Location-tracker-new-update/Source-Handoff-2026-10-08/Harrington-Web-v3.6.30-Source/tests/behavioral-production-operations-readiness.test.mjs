import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = async (path) => readFile(new URL(path, import.meta.url), "utf8");

test("production readiness remains permission protected and never returns relay credentials", async () => {
  const route = await source("../app/api/system-health/route.ts");
  const readiness = await source("../lib/domain/production-readiness.ts");

  assert.match(route, /requirePermission\(actor, PERMISSIONS\.AUDIT_LOGS_VIEW\)/);
  assert.match(route, /productionReadinessSnapshot\(\)/);
  assert.match(route, /"Cache-Control": "private, no-store"/);
  assert.match(readiness, /inspectCallRelay\(\)/);
  assert.doesNotMatch(readiness, /WEBRTC_CLOUDFLARE_TURN_API_TOKEN/);
  assert.doesNotMatch(readiness, /DB_PASSWORD/);
});

test("operations readiness covers database, security, relay, tracking, storage and backups", async () => {
  const readiness = await source("../lib/domain/production-readiness.ts");
  const environment = await source("../.env.production.example");
  const center = await source("../app/crm/enterprise/SystemHealthCenter.tsx");

  for (const key of ["database", "origin", "sessions", "realtime", "tracking", "retention", "uploads", "backup"]) {
    assert.match(readiness, new RegExp(`key: "${key}"`));
  }
  assert.match(readiness, /locationTrackingIntervalSeconds === 5/);
  assert.match(environment, /BACKUP_LAST_VERIFIED_AT=/);
  assert.match(environment, /BACKUP_MAX_AGE_HOURS=24/);
  assert.match(center, /Production readiness/);
  assert.match(center, /snapshot\.operations\.checks\.map/);
});
