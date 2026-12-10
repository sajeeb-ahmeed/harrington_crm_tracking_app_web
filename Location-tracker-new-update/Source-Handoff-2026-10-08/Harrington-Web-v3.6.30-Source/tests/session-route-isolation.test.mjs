import assert from "node:assert/strict";
import test from "node:test";
import { defaultWorkSession, sessionRoutePoints } from "../lib/domain/session-route.ts";

const point = (id, attendanceSessionId, minute, overrides = {}) => ({
  id,
  attendanceSessionId,
  latitude: 23.78 + minute / 10000,
  longitude: 90.41 + minute / 10000,
  accuracy: 12,
  capturedAt: new Date(`2026-09-01T04:${String(minute).padStart(2, "0")}:00.000Z`),
  verification: "VERIFIED",
  suspicionFlags: [],
  ...overrides,
});

test("movement route contains only the selected work session", () => {
  const route = sessionRoutePoints([
    point("a1", "attendance-a", 1),
    point("b1", "attendance-b", 2),
    point("a2", "attendance-a", 3),
  ], "attendance-a");
  assert.deepEqual(route.map((item) => item.id), ["a1", "a2"]);
});

test("route validation excludes unsafe evidence and preserves sampled endpoints", () => {
  const points = Array.from({ length: 20 }, (_, index) => point(`p${index}`, "attendance-a", index));
  points.push(point("bad", "attendance-a", 20, { verification: "UNVERIFIED" }));
  const route = sessionRoutePoints(points, "attendance-a", 5);
  assert.equal(route.length, 5);
  assert.equal(route[0].id, "p0");
  assert.equal(route.at(-1).id, "p19");
  assert.equal(route.some((item) => item.id === "bad"), false);
});

test("active work session is default, then newest completed session", () => {
  const sessions = [
    { id: "latest", status: "CLOSED", checkInTime: "2026-09-01T05:00:00.000Z" },
    { id: "active", status: "OPEN", checkInTime: "2026-09-01T04:00:00.000Z" },
  ];
  assert.equal(defaultWorkSession(sessions)?.id, "active");
  assert.equal(defaultWorkSession(sessions.filter((session) => session.status === "CLOSED"))?.id, "latest");
});
