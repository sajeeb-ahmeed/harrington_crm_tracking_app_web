import { rm } from "node:fs/promises";
import path from "node:path";

if (process.env.CONFIRM_MIGRATION_CLEANUP !== "DELETE_PREPARED_MIGRATION_DATA") {
  throw new Error("Set CONFIRM_MIGRATION_CLEANUP=DELETE_PREPARED_MIGRATION_DATA before removing prepared migration data.");
}
const target = path.resolve("migration", "prepared");
await rm(target, { recursive: true, force: true });
console.log(JSON.stringify({ ok: true, removed: target }, null, 2));
