import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("phase 7 records device connection evidence without rejecting older app payloads", async () => {
  const [schema, model, health, mobileHealth] = await Promise.all([
    read("lib/schemas.ts"),
    read("db/models/enterprise.ts"),
    read("lib/domain/device-health.ts"),
    read("../Harrington-Mobile-v1.4.0-build23-Source/src/tracking/health.ts"),
  ]);
  assert.match(schema, /networkType:[\s\S]*\.optional\(\)/);
  assert.match(schema, /internetReachable:[\s\S]*\.optional\(\)/);
  assert.match(model, /cellularGeneration/);
  assert.match(health, /input\.health\.networkType/);
  assert.match(mobileHealth, /NetInfo\.fetch\(\)/);
  assert.match(mobileHealth, /connectionExpensive/);
});

test("phase 7 administrator view explains mobile-data and Wi-Fi state", async () => {
  const center = await read("app/crm/enterprise/DeviceReleaseCenter.tsx");
  assert.match(center, /Mobile data/);
  assert.match(center, /Wi-Fi/);
  assert.match(center, /Internet check/);
  assert.match(center, /Metered \/ data saver may apply/);
});
