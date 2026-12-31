import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { lateRoute } from "../lib/domain/late-route.ts";

const rules = { minMovement: 25, anchorMs: 10 * 60_000 };
const start = Date.UTC(2026, 11, 31, 6, 33, 20);
// 0.001 degrees of latitude is about 111 metres.
const spot = (minutes, north = 0) => ({ latitude: 23.838 + north / 111_000, longitude: 90.365, capturedAt: new Date(start + minutes * 60_000) });
const fill = (route, spots) => spots.filter((item) => route.needs(item) && (route.add(item), true));

test("a held trip fills the hole although newer positions are already stored", () => {
  // Stored: the last one before the phone slept, then two fresh ones from wake signals.
  const route = lateRoute([spot(0), spot(90, 1_000), spot(100, 1_000)], rules);
  // Held: 20 minutes on the road at 50 m a minute, then still until minute 99.
  const held = Array.from({ length: 99 * 6 }, (_, index) => { const minutes = (index + 1) / 6; return spot(minutes, Math.min(minutes, 20) * 50); });
  const added = fill(route, held);
  const times = [spot(0), ...added, spot(90), spot(100)].map((item) => new Date(item.capturedAt).getTime()).sort((a, b) => a - b);
  assert.ok(Math.max(...times.slice(1).map((time, index) => time - times[index])) <= 10 * 60_000, "no gap longer than 10 minutes");
  assert.ok(added.filter((item) => item.capturedAt <= spot(20).capturedAt).length >= 30, "the road itself is on the map");
  assert.ok(added.filter((item) => item.capturedAt > spot(21).capturedAt).length <= 8, "a stay adds one position per 10 minutes");
});

test("late positions that say nothing new are not stored", () => {
  const route = lateRoute([spot(0), spot(9), spot(18)], rules);
  assert.equal(fill(route, [spot(0), spot(1), spot(5, 10), spot(9), spot(12, 20)]).length, 0);
  assert.equal(route.needs(spot(12, 60)), true, "but a detour is");
  assert.equal(lateRoute([], rules).needs(spot(3)), true);
});

test("the same positions sent twice are added once, in any stored order", () => {
  const held = [spot(12), spot(13, 100), spot(14, 200)];
  const route = lateRoute([spot(30, 200), spot(0)], rules);
  assert.equal(fill(route, held).length, 3);
  assert.equal(fill(route, held).length, 0);
});

test("a late position never moves the live position, the place or the zone", async () => {
  const batch = await readFile(new URL("../app/api/locations/batch/route.ts", import.meta.url), "utf8");
  const stop = batch.indexOf("if (late) {");
  assert.ok(stop > 0 && stop < batch.indexOf("lastCapturedMs = new Date(checkpoint.capturedAt)"));
  assert.ok(stop < batch.indexOf("await recordZoneTransition({") && stop < batch.indexOf("persisted.push({"));
  assert.match(batch, /capturedMs <= storedUntilMs && capturedMs >= attendanceStartMs/, "nothing from before the check-in");
  const checkpoint = await readFile(new URL("../lib/domain/checkpoint-tracking.ts", import.meta.url), "utf8");
  assert.match(checkpoint, /input\.trackingSessionId && !input\.late/);
});
