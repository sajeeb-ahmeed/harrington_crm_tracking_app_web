import assert from "node:assert/strict";
import test from "node:test";
import { currentPlaceForPosition } from "../lib/domain/current-place.ts";

const position = {
  latitude: 23.79405,
  longitude: 90.41515,
  accuracy: 3,
};

test("live device address wins over profile-independent fallbacks", () => {
  const result = currentPlaceForPosition(
    { ...position, placeLabel: "Road 10B, Banani, Dhaka, Bangladesh" },
    null,
    null,
  );
  assert.equal(result?.label, "Road 10B, Banani, Dhaka, Bangladesh");
  assert.equal(result?.source, "device");
  assert.equal(result?.precise, true);
});

test("a spatially stale cached address is never shown as current", () => {
  const result = currentPlaceForPosition(position, {
    latitude: 23.70000,
    longitude: 90.30000,
    formatted: "Old profile or checkpoint address",
    placeName: "Old address",
    area: "Old area",
    city: "Dhaka",
    provider: "device",
  }, null);
  assert.match(result?.label || "", /^Live GPS · 23\.79405, 90\.41515$/);
  assert.equal(result?.source, "coordinates");
});

test("a nearby resolved address remains valid for the current GPS sample", () => {
  const result = currentPlaceForPosition(position, {
    latitude: 23.79406,
    longitude: 90.41514,
    formatted: "House 7, Road 10B, Banani, Dhaka",
    placeName: "House 7, Road 10B",
    area: "Banani",
    city: "Dhaka",
    provider: "device",
  }, null);
  assert.equal(result?.label, "House 7, Road 10B, Banani, Dhaka");
  assert.equal(result?.source, "device");
});
