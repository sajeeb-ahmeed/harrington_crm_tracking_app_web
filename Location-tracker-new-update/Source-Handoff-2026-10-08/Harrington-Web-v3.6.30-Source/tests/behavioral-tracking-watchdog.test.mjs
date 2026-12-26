import assert from "node:assert/strict";
import test from "node:test";
import { assessTrackingWatchdog, canWakeSafely, decideWakePush } from "../lib/domain/tracking-watchdog.ts";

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

test("wake push repeats every three minutes, not every watchdog pass", () => {
  assert.equal(decideWakePush({ now, ageSeconds: 600, lastWakeAt: minutesAgo(2), windowStartAt: minutesAgo(2), windowCount: 1 }).send, false);
  const again = decideWakePush({ now, ageSeconds: 600, lastWakeAt: minutesAgo(3), windowStartAt: minutesAgo(3), windowCount: 1 });
  assert.equal(again.send, true);
  assert.equal(again.windowCount, 2);
});

test("wake push has no hourly limit while the phone stays quiet", () => {
  const seventh = decideWakePush({ now, ageSeconds: 3000, lastWakeAt: minutesAgo(3), windowStartAt: minutesAgo(50), windowCount: 6 });
  assert.equal(seventh.send, true);
  assert.equal(seventh.windowCount, 7);
  let sent = 0;
  let state = { lastWakeAt: null, windowStartAt: null, windowCount: 0 };
  for (let second = 0; second < 6 * 3600; second += 15) {
    const at = new Date(now.getTime() + second * 1_000);
    const wake = decideWakePush({ now: at, ageSeconds: 180 + second, ...state });
    state = { lastWakeAt: wake.send ? at : state.lastWakeAt, windowStartAt: wake.windowStartAt, windowCount: wake.windowCount };
    if (wake.send) sent += 1;
  }
  assert.equal(sent, 120);
  const nextHour = decideWakePush({ now, ageSeconds: 4000, lastWakeAt: minutesAgo(6), windowStartAt: minutesAgo(60), windowCount: 20 });
  assert.equal(nextHour.send, true);
  assert.equal(nextHour.windowCount, 1);
});

test("a wake goes only to phones whose update keeps location running", () => {
  // Corrected updates: the first one, the next ones, and any published later.
  assert.equal(canWakeSafely("01a2a6a6-0000-7000-8000-000000000000"), true);
  assert.equal(canWakeSafely("01a2a6b1-d857-7000-8000-000000000000"), true);
  assert.equal(canWakeSafely("01a2a795-5fb7-745b-ba2d-e2f08542d90c"), true);
  assert.equal(canWakeSafely("01A2A788-F71E-7C5E-8245-AA31E88F1855"), true);
  assert.equal(canWakeSafely("01a3ffff-0000-7000-8000-000000000000"), true);
  // The update that stopped location, and older ones.
  assert.equal(canWakeSafely("01a2a0fb-5a9a-7000-8000-000000000000"), false);
  assert.equal(canWakeSafely("01a29db1-ef7d-7000-8000-000000000000"), false);
  // Bundles built into an APK (random ids), and phones that report nothing.
  assert.equal(canWakeSafely("26948b82-98a0-4591-bac7-73989d63bf69"), false);
  assert.equal(canWakeSafely("e8c43398-3c06-4000-8000-000000000000"), false);
  assert.equal(canWakeSafely(null), false);
  assert.equal(canWakeSafely(undefined), false);
  assert.equal(canWakeSafely(""), false);
  assert.equal(canWakeSafely("01a2a795"), false);
});
