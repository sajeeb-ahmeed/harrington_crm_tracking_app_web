import "../lib/env";
import { connectDatabase, disconnectDatabase } from "../db/mysql";
import { LocationLog, User } from "../db/models";
import { getProfilePhoto } from "../db/gridfs";
import { sanitizedDatabaseSummary } from "./qa-safety";

const apply = process.argv.includes("--apply");
const repairReason = "Legacy weak GPS fix retained during the 2026-08 integrity repair.";

async function main(): Promise<void> {
  await connectDatabase();
  const locations = await LocationLog.find({}).lean();
  const weakWithoutReason = locations.filter((row) => row.accuracy > 100 && !row.reason?.trim());
  const usersWithPhotos = await User.find({ photoKey: { $ne: null } }).select("id employeeId photoKey").lean();
  const stalePhotoUsers = [] as typeof usersWithPhotos;
  for (const user of usersWithPhotos) {
    if (!user.photoKey) continue;
    const stored = await getProfilePhoto(user.photoKey);
    if (!stored) stalePhotoUsers.push(user);
  }

  console.log(JSON.stringify({
    ...sanitizedDatabaseSummary(),
    mode: apply ? "APPLY" : "DRY_RUN",
    weakLocationRecordsWithoutReason: weakWithoutReason.length,
    ids: weakWithoutReason.map((row) => row.id),
    staleProfilePhotoReferences: stalePhotoUsers.length,
    staleProfilePhotoEmployees: stalePhotoUsers.map((user) => user.employeeId),
  }, null, 2));

  if (!apply) {
    console.log("Dry run only. Export a backup, then rerun with --apply.");
    return;
  }

  let repaired = 0;
  for (const row of weakWithoutReason) {
    const result = await LocationLog.updateOne(
      { id: row.id },
      { $set: { reason: repairReason } },
    );
    repaired += result.modifiedCount;
  }
  if (repaired !== weakWithoutReason.length) {
    throw new Error(`Expected to repair ${weakWithoutReason.length} checkpoint(s), but MySQL reported ${repaired} update(s).`);
  }
  let repairedPhotos = 0;
  for (const user of stalePhotoUsers) {
    const result = await User.updateOne(
      { id: user.id, photoKey: user.photoKey },
      { $set: { photoKey: null } },
    );
    repairedPhotos += result.modifiedCount;
  }
  if (repairedPhotos !== stalePhotoUsers.length) {
    throw new Error(`Expected to repair ${stalePhotoUsers.length} stale photo reference(s), but MySQL reported ${repairedPhotos} update(s).`);
  }
  console.log(`Integrity repair complete: ${repaired} weak checkpoint reason(s) and ${repairedPhotos} stale profile photo reference(s) restored.`);
}

main()
  .catch((error) => {
    console.error("Integrity repair failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
