import assert from "node:assert/strict";
import test from "node:test";
import { assessTrackingWatchdog, decideWakePush } from "../lib/domain/tracking-watchdog.ts";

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

const minutesAgo = (minutes) => new Date(now.getTime() - minutes * 60_000);

test("wake push waits three minutes of silence before the first wake", () => {
  assert.equal(decideWakePush({ now, ageSeconds: 179, lastWakeAt: null, windowStartAt: null, windowCount: 0 }).send, false);
  const first = decideWakePush({ now, ageSeconds: 180, lastWakeAt: null, windowStartAt: null, windowCount: 0 });
  assert.equal(first.send, true);
  assert.equal(first.windowCount, 1);
  assert.equal(first.windowStartAt.toISOString(), now.toISOString());
});

test("wake push repeats every five minutes, not every watchdog pass", () => {
  assert.equal(decideWakePush({ now, ageSeconds: 600, lastWakeAt: minutesAgo(4), windowStartAt: minutesAgo(4), windowCount: 1 }).send, false);
  const again = decideWakePush({ now, ageSeconds: 600, lastWakeAt: minutesAgo(5), windowStartAt: minutesAgo(5), windowCount: 1 });
  assert.equal(again.send, true);
  assert.equal(again.windowCount, 2);
});

test("wake push stops at six an hour and starts again in the next hour", () => {
  assert.equal(decideWakePush({ now, ageSeconds: 3000, lastWakeAt: minutesAgo(6), windowStartAt: minutesAgo(50), windowCount: 6 }).send, false);
  const nextHour = decideWakePush({ now, ageSeconds: 4000, lastWakeAt: minutesAgo(6), windowStartAt: minutesAgo(60), windowCount: 6 });
  assert.equal(nextHour.send, true);
  assert.equal(nextHour.windowCount, 1);
});
