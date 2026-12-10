import "../lib/env";
import { connectDatabase, disconnectDatabase } from "../db/mysql";
import { LocationLog, SystemSetting } from "../db/models";

async function main(): Promise<void> {
  await connectDatabase();
  const setting = await SystemSetting.findOne({ key: "location.retention_days" }).lean();
  const configured = Number(setting?.value ?? process.env.LOCATION_RETENTION_DAYS ?? 90);
  const retentionDays = Number.isFinite(configured) ? Math.max(7, Math.min(3650, Math.floor(configured))) : 90;
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const result = await LocationLog.deleteMany({ capturedAt: { $lt: cutoff } });
  console.log(`Location retention complete: ${result.deletedCount} point(s) older than ${retentionDays} days removed.`);
}

main()
  .catch((error) => {
    console.error("Location retention failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
