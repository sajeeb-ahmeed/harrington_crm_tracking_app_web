import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { TrackingSession } from "../db/models/index.ts";
import { saveTrackingProgress } from "../lib/domain/tracking-progress.ts";

test("an upload stores its progress without touching whether the session is running", async () => {
  const original = TrackingSession.updateOne;
  const writes = [];
  TrackingSession.updateOne = async (filter, update) => { writes.push({ filter, update }); return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 }; };
  try {
    // Read as ACTIVE before the check-out, written after it.
    await saveTrackingProgress({ id: "t1", employeeId: "e1", attendanceSessionId: "a1", status: "ACTIVE", startedAt: new Date(), stoppedAt: null, lastSequenceNumber: 12, lastHeartbeatAt: new Date(0) });
  } finally { TrackingSession.updateOne = original; }
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].filter, { id: "t1", employeeId: "e1" });
  assert.deepEqual(Object.keys(writes[0].update.$set).sort(), ["lastHeartbeatAt", "lastSequenceNumber"]);
});

test("location routes never write a whole tracking record back", async () => {
  for (const route of ["batch", "checkpoint"]) {
    const source = await readFile(new URL(`../app/api/locations/${route}/route.ts`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /tracking\.save\(\)/);
    assert.match(source, /saveTrackingProgress\(tracking\)/);
  }
  const attendance = await readFile(new URL("../app/api/attendance/route.ts", import.meta.url), "utf8");
  assert.equal(attendance.match(/await closeLeftoverTracking\([^)]*(\(\))?\);\s+(if \(trackingId\) )?await TrackingSession\.create/g)?.length, 2);
});
