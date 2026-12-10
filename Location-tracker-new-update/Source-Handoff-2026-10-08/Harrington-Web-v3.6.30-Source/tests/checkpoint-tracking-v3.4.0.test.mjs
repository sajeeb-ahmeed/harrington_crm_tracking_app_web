import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  assertFreshCheckpoint,
  buildHourlyHistory,
  checkpointReasonRequired,
  classifyCheckpoint,
  geohash,
} from "../lib/domain/checkpoint-tracking.ts";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("accuracy and client distance classification follows the checkpoint contract", () => {
  assert.equal(classifyCheckpoint(34, 80, 150), "VERIFIED");
  assert.equal(classifyCheckpoint(55, 180, 150), "WEAK");
  assert.equal(classifyCheckpoint(34, null, 150), "WEAK");
  assert.equal(classifyCheckpoint(180, 20, 150), "UNVERIFIED");
  assert.equal(classifyCheckpoint(20, 500, 150), "UNVERIFIED");
});

test("checkpoint freshness rejects replay beyond two minutes", () => {
  const now = Date.parse("2026-07-28T10:00:00.000Z");
  assert.doesNotThrow(() => assertFreshCheckpoint(new Date(now - 119_000), now));
  assert.throws(() => assertFreshCheckpoint(new Date(now - 121_000), now), /within two minutes/);
});

test("poor accuracy requires a typed reason but does not hard-block with one", () => {
  assert.throws(() => checkpointReasonRequired(150, ""), /Explain why/);
  assert.doesNotThrow(() => checkpointReasonRequired(150, "Client basement; GPS remained weak after retry."));
});

test("geohash cache keys are stable at nine-character precision", () => {
  assert.equal(geohash(23.8103, 90.4125, 9), geohash(23.8103, 90.4125, 9));
  assert.equal(geohash(23.8103, 90.4125, 9).length, 9);
  assert.notEqual(geohash(23.8103, 90.4125, 9), geohash(23.8203, 90.4225, 9));
});

test("hourly Dhaka history shows gaps instead of inventing a route", () => {
  const base = {
    employeeId: "sales-1", attendanceSessionId: "attendance-1", trackingSessionId: null,
    visitId: null, messageId: null, latitude: 23.81, longitude: 90.41, accuracy: 20,
    placeId: null, verification: "WEAK", distanceToClientMeters: null, positionSource: "gps",
    reason: null, foreground: true, userAgent: "", suspicionFlags: [], createdAt: new Date(),
  };
  const result = buildHourlyHistory({
    checkIn: new Date("2026-07-28T03:00:00.000Z"),
    checkOut: new Date("2026-07-28T06:30:00.000Z"),
    locations: [
      { ...base, id: "in", source: "ATTENDANCE_CHECKIN", capturedAt: new Date("2026-07-28T03:00:00.000Z") },
      { ...base, id: "out", source: "ATTENDANCE_CHECKOUT", capturedAt: new Date("2026-07-28T06:30:00.000Z") },
    ],
  });
  assert.equal(result.daySummary.unaccountedHours, 2);
  assert.equal(result.hours.filter((hour) => hour.gap).length, 2);
  assert.equal(result.hours[0].hour.includes("+06:00"), true);
});

test("hourly history excludes checked-out time between separate work sessions", () => {
  const base = {
    employeeId: "sales-1", attendanceSessionId: "attendance-1", trackingSessionId: null,
    visitId: null, messageId: null, latitude: 23.81, longitude: 90.41, accuracy: 20,
    placeId: null, verification: "WEAK", distanceToClientMeters: null, positionSource: "gps",
    reason: null, foreground: true, userAgent: "", suspicionFlags: [], createdAt: new Date(),
  };
  const locations = [
    ["in-1", "ATTENDANCE_CHECKIN", "2026-07-28T03:00:00.000Z"],
    ["out-1", "ATTENDANCE_CHECKOUT", "2026-07-28T04:00:00.000Z"],
    ["in-2", "ATTENDANCE_CHECKIN", "2026-07-28T06:00:00.000Z"],
    ["out-2", "ATTENDANCE_CHECKOUT", "2026-07-28T07:00:00.000Z"],
  ].map(([id, source, capturedAt]) => ({ ...base, id, source, capturedAt: new Date(capturedAt) }));
  const result = buildHourlyHistory({
    locations,
    attendanceWindows: [
      { checkIn: new Date("2026-07-28T03:00:00.000Z"), checkOut: new Date("2026-07-28T04:00:00.000Z") },
      { checkIn: new Date("2026-07-28T06:00:00.000Z"), checkOut: new Date("2026-07-28T07:00:00.000Z") },
    ],
  });
  assert.equal(result.daySummary.unaccountedHours, 0);
  assert.equal(result.hours.some((hour) => hour.hour.includes("05:00")), false);
});

test("system role defaults hide location and route views from Sales User and legacy User", async () => {
  const permissions = await read("lib/permissions.ts");
  const fieldSelf = permissions.slice(permissions.indexOf("const FIELD_SELF"), permissions.indexOf("const ADMIN_RESTRICTED"));
  assert.doesNotMatch(fieldSelf, /LOCATION_VIEW|LOCATION_LIVE|LOCATION_HISTORY/);
  const manager = permissions.slice(permissions.indexOf("SALES_MANAGER:"), permissions.indexOf("SALES_USER:"));
  assert.match(manager, /LOCATION_HISTORY/);
});

test("business actions own their checkpoints and live tracking keeps stationary evidence anchors", async () => {
  const [visitStart, visits, attendance, legacyLocation, heartbeat, batch] = await Promise.all([
    read("app/api/visits/start/route.ts"),
    read("app/api/visits/route.ts"),
    read("app/api/attendance/route.ts"),
    read("app/api/locations/route.ts"),
    read("app/api/locations/checkpoint/route.ts"),
    read("app/api/locations/batch/route.ts"),
  ]);
  assert.match(visitStart, /source: "VISIT_START"/);
  assert.match(visits, /source: "VISIT_END"/);
  assert.match(visits, /source: "CATALOG_DISTRIBUTED"/);
  assert.match(attendance, /source: "ATTENDANCE_CHECKIN"/);
  assert.match(attendance, /source: "ATTENDANCE_CHECKOUT"/);
  assert.match(legacyLocation, /status: 410/);
  assert.match(heartbeat, /minimumMovementMeters/);
  assert.match(heartbeat, /No significant movement since last checkpoint/);
  assert.match(heartbeat, /persisted: false/);
  assert.match(heartbeat, /STATIONARY_EVIDENCE_INTERVAL_MS/);
  assert.match(batch, /stationaryAnchorDue/);
});

test("migration preserves legacy evidence as unverified and creates required indexes", async () => {
  const schema = await read("db/sql-schema.ts");
  assert.match(schema, /WHEN 'CHECK_IN' THEN 'ATTENDANCE_CHECKIN'/);
  assert.match(schema, /WHEN 'LIVE_TRACKING' THEN 'HEARTBEAT'/);
  assert.match(schema, /\$\.verification/);
  assert.match(schema, /UNVERIFIED/);
  assert.match(schema, /idx_emp_captured/);
  assert.match(schema, /idx_visit/);
  assert.match(schema, /idx_source_captured/);
  assert.match(schema, /checkpoint_tracking_v1/);
});
