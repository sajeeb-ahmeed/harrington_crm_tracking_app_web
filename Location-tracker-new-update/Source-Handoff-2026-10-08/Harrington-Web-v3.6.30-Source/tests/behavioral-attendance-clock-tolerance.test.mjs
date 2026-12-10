import assert from "node:assert/strict";
import test from "node:test";
import { anchorGeoToEventTime, GeoValidationError, normalizeGeo } from "../lib/geo.ts";

const point = { latitude: 23.78, longitude: 90.41, accuracy: 850 };

test("check-in keeps a fresh device timestamp", () => {
  const now = new Date();
  const capturedAt = new Date(now.getTime() - 30_000).toISOString();
  const geo = anchorGeoToEventTime({ ...point, capturedAt }, now);
  assert.equal(geo.capturedAt.toISOString(), capturedAt);
  assert.equal(geo.clockAdjusted, false);
});

test("a handset clock running ahead is re-anchored instead of rejected", () => {
  const now = new Date();
  const geo = anchorGeoToEventTime({ ...point, capturedAt: new Date(now.getTime() + 45 * 60_000).toISOString() }, now);
  assert.equal(geo.capturedAt.getTime(), now.getTime());
  assert.equal(geo.clockAdjusted, true);
});

test("a stale cached fix is re-anchored to the event time", () => {
  const now = new Date();
  const geo = anchorGeoToEventTime({ ...point, capturedAt: new Date(now.getTime() - 9 * 60_000).toISOString() }, now);
  assert.equal(geo.capturedAt.getTime(), now.getTime());
});

test("invalid coordinates are a 400 validation error, not a server error", () => {
  assert.throws(() => anchorGeoToEventTime({ latitude: 123, longitude: 0, accuracy: 5 }, new Date()), (error) => {
    assert.ok(error instanceof GeoValidationError);
    assert.equal(error.status, 400);
    return true;
  });
  assert.throws(() => normalizeGeo({ ...point, capturedAt: new Date(Date.now() + 3_600_000).toISOString() }), (error) => error.status === 400);
});
