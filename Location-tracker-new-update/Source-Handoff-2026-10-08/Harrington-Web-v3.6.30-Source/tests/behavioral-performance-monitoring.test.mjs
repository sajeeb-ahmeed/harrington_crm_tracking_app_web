import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { PerformanceEvent } from "../db/models/index.ts";
import { connectDatabase } from "../db/mysql.ts";
import { observeApiRequest, observeDatabaseProbe, storeClientPerformanceEvents, systemPerformanceSnapshot } from "../lib/domain/performance-monitor.ts";

test("performance monitor summarizes API, database and client failures", async () => {
  await connectDatabase();
  const employeeId = `performance-qa-${Date.now()}`;
  observeApiRequest({ path: "/api/qa-fast", method: "GET", durationMs: 42, statusCode: 200 });
  observeApiRequest({ path: "/api/qa-slow", method: "POST", durationMs: 1_420, statusCode: 503 });
  observeDatabaseProbe(18, true);
  await storeClientPerformanceEvents({ employeeId, events: [{ kind: "MOBILE_CRASH", name: "qa-render-error", success: false, detail: "QA crash", platform: "android" }] });
  try {
    const snapshot = await systemPerformanceSnapshot();
    assert.equal(snapshot.status, "ATTENTION");
    assert.ok(snapshot.server.api.samples >= 2);
    assert.ok(snapshot.server.api.slow >= 1);
    assert.ok(snapshot.server.api.errors >= 1);
    assert.ok(snapshot.server.database.samples >= 1);
    assert.ok(snapshot.clients.byKind.MOBILE_CRASH.count >= 1);
    assert.ok(snapshot.recentFailures.some((event) => event.employeeId === employeeId));
  } finally {
    await PerformanceEvent.deleteMany({ employeeId });
  }
});

test("client telemetry removes sensitive metadata and clamps unsafe values", async () => {
  await connectDatabase();
  const employeeId = `performance-sanitize-${Date.now()}`;
  await storeClientPerformanceEvents({ employeeId, events: [{ kind: "MOBILE_API", name: "GET /api/test", durationMs: -12, statusCode: 4000, metadata: { token: "secret", route: "/api/test" } }] });
  try {
    const [event] = await PerformanceEvent.find({ employeeId }).lean();
    assert.equal(event.durationMs, 0);
    assert.equal(event.statusCode, 999);
    assert.equal(event.metadata.token, undefined);
    assert.equal(event.metadata.route, "/api/test");
  } finally {
    await PerformanceEvent.deleteMany({ employeeId });
  }
});

test("a resent performance batch is accepted once and never blocks newer reports", async () => {
  const employeeId = `performance-${randomUUID()}`;
  const sent = { id: randomUUID(), kind: "MOBILE_API", name: "GET /api/first", success: true };
  await storeClientPerformanceEvents({ employeeId, events: [sent] });
  const accepted = await storeClientPerformanceEvents({ employeeId, events: [sent, { id: randomUUID(), kind: "MOBILE_CRASH", name: "newer", success: false }] });
  assert.equal(accepted, 2);
  const rows = await PerformanceEvent.find({ employeeId }).lean();
  assert.deepEqual(rows.map((row) => row.name).sort(), ["GET /api/first", "newer"]);
  await PerformanceEvent.deleteMany({ employeeId });
});
