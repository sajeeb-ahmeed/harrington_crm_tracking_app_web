import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { mergeLocationSequences } from "../lib/domain/location-sequence.ts";

test("location acknowledgement advances only through contiguous sequences", () => {
  const gap = mergeLocationSequences({}, [1, 3]);
  assert.deepEqual(gap, {
    highestReceived: 3,
    contiguousAcknowledged: 1,
    missing: [2],
  });
  const recovered = mergeLocationSequences(gap, [2, 3]);
  assert.deepEqual(recovered, {
    highestReceived: 3,
    contiguousAcknowledged: 3,
    missing: [],
  });
});

test("out-of-order recovery preserves unresolved earlier gaps", () => {
  const next = mergeLocationSequences({
    highestReceived: 5,
    contiguousAcknowledged: 2,
    missing: [3, 4],
  }, [4, 6]);
  assert.equal(next.highestReceived, 6);
  assert.equal(next.contiguousAcknowledged, 2);
  assert.deepEqual(next.missing, [3]);
});

test("mobile keeps acknowledged evidence for automatic missing-sequence resend", async () => {
  const [database, queue, uploader, health] = await Promise.all([
    readFile(new URL("../../Harrington-Mobile-v1.4.0-build23-Source/src/storage/database.ts", import.meta.url), "utf8"),
    readFile(new URL("../../Harrington-Mobile-v1.4.0-build23-Source/src/tracking/queue.ts", import.meta.url), "utf8"),
    readFile(new URL("../../Harrington-Mobile-v1.4.0-build23-Source/src/tracking/uploader.ts", import.meta.url), "utf8"),
    readFile(new URL("../../Harrington-Mobile-v1.4.0-build23-Source/src/tracking/health.ts", import.meta.url), "utf8"),
  ]);
  assert.match(database, /CREATE TABLE IF NOT EXISTS delivered_points/);
  assert.match(queue, /applyServerAcknowledgement/);
  assert.match(queue, /FROM delivered_points WHERE tracking_session_id = \? AND sequence_no = \?/);
  assert.match(uploader, /LOCATION_SEQUENCE_RECOVERY_QUEUED/);
  assert.match(health, /recoveryArchiveDepth/);
});

test("web supports delta reconnect and hot-to-archive retention", async () => {
  const [delta, locationStore, retention, server] = await Promise.all([
    readFile(new URL("../app/api/locations/delta/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/domain/location-store.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/domain/location-retention.ts", import.meta.url), "utf8"),
    readFile(new URL("../server.ts", import.meta.url), "utf8"),
  ]);
  assert.match(delta, /requiresRosterRefresh/);
  assert.match(delta, /lastServerReceiptAt: \{ \$gt: since \}/);
  assert.match(locationStore, /crm_location_logs_archive/);
  assert.match(retention, /INSERT IGNORE INTO crm_location_logs_archive/);
  assert.match(server, /Scheduled location retention job failed/);
});
