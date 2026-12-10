import type { RowDataPacket } from "mysql2/promise";
import { activeConnection } from "@/db/mysql";
import { SystemSetting } from "@/db/models";

const DAY_MS = 24 * 60 * 60_000;
const BATCH_SIZE = 5_000;

const boundedDays = (value: unknown, fallback: number, minimum: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(minimum, Math.min(3_650, Math.floor(parsed))) : fallback;
};

export async function locationRetentionPolicy() {
  const settings = await SystemSetting.find({ key: { $in: ["location.archive_after_days", "location.retention_days"] } }).lean();
  const values = new Map(settings.map((setting) => [setting.key, setting.value]));
  const archiveAfterDays = boundedDays(values.get("location.archive_after_days"), 90, 30);
  const retentionDays = Math.max(archiveAfterDays + 1, boundedDays(values.get("location.retention_days"), 730, 90));
  return { archiveAfterDays, retentionDays };
}

export async function runLocationRetention(now = new Date()) {
  const db = activeConnection();
  const policy = await locationRetentionPolicy();
  const archiveBefore = new Date(now.getTime() - policy.archiveAfterDays * DAY_MS).toISOString();
  const deleteBefore = new Date(now.getTime() - policy.retentionDays * DAY_MS).toISOString();
  await db.query(
    `INSERT IGNORE INTO crm_location_logs_archive
       (record_key, unique_a, unique_b, unique_c, data, created_at, updated_at)
     SELECT record_key, unique_a, unique_b, unique_c, data, created_at, updated_at
     FROM crm_location_logs
     WHERE captured_at < ?
     ORDER BY captured_at ASC
     LIMIT ${BATCH_SIZE}`,
    [archiveBefore],
  );
  const [archiveRows] = await db.query<RowDataPacket[]>(
    "SELECT record_key FROM crm_location_logs_archive WHERE captured_at < ? ORDER BY captured_at ASC LIMIT ?",
    [archiveBefore, BATCH_SIZE],
  );
  if (archiveRows.length) {
    const keys = archiveRows.map((row) => String(row.record_key));
    await db.query(`DELETE FROM crm_location_logs WHERE record_key IN (${keys.map(() => "?").join(",")})`, keys);
  }
  const [expiredRows] = await db.query<RowDataPacket[]>(
    "SELECT record_key FROM crm_location_logs_archive WHERE captured_at < ? ORDER BY captured_at ASC LIMIT ?",
    [deleteBefore, BATCH_SIZE],
  );
  if (expiredRows.length) {
    const keys = expiredRows.map((row) => String(row.record_key));
    await db.query(`DELETE FROM crm_location_logs_archive WHERE record_key IN (${keys.map(() => "?").join(",")})`, keys);
  }
  return { ...policy, archived: archiveRows.length, deleted: expiredRows.length, archiveBefore, deleteBefore };
}
