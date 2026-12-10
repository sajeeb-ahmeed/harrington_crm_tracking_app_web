import assert from "node:assert/strict";
import test from "node:test";
import { assessTrackingWatchdog } from "../lib/domain/tracking-watchdog.ts";

const now = new Date("2026-08-31T06:00:00.000Z");

test("watchdog keeps a checked-in device healthy while five-second heartbeats arrive", () => {
  const result = assessTrackingWatchdog({
    now,
    checkInAt: "2026-08-31T05:00:00.000Z",
    deviceSeenAt: "2026-08-31T05:59:55.000Z",
    heartbeatAt: "2026-08-31T05:59:55.000Z",
    reportedLocationAt: "2026-08-31T05:59:55.000Z",
    staleSeconds: 60,
  });
  assert.equal(result.stale, false);
  assert.equal(result.ageSeconds, 5);
});

test("watchdog raises an interruption after the configured stale threshold", () => {
  const result = assessTrackingWatchdog({
    now,
    checkInAt: "2026-08-31T05:00:00.000Z",
    deviceSeenAt: "2026-08-31T05:58:59.000Z",
    heartbeatAt: "2026-08-31T05:58:58.000Z",
    reportedLocationAt: "2026-08-31T05:58:57.000Z",
    staleSeconds: 60,
  });
  assert.equal(result.stale, true);
  assert.equal(result.ageSeconds, 61);
  assert.equal(result.lastSignalAt.toISOString(), "2026-08-31T05:58:59.000Z");
});

test("watchdog uses the newest server signal and does not require movement", () => {
  const result = assessTrackingWatchdog({
    now,
    checkInAt: "2026-08-31T05:00:00.000Z",
    deviceSeenAt: "2026-08-31T05:50:00.000Z",
    heartbeatAt: "2026-08-31T05:59:50.000Z",
    reportedLocationAt: "2026-08-31T05:50:00.000Z",
    staleSeconds: 60,
  });
  assert.equal(result.stale, false);
  assert.equal(result.ageSeconds, 10);
});
