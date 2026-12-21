import { randomUUID } from "node:crypto";
import { Department, SystemSetting } from "@/db/models";
import { ensurePermissionDefinitions } from "@/lib/permissions";

const DEPARTMENTS = [
  { key: "MANAGEMENT", name: "Management", description: "Executive and administrative leadership." },
  { key: "SALES_MARKETING", name: "Sales & Marketing", description: "Field sales, marketing, and client engagement." },
  { key: "HUMAN_RESOURCES", name: "Human Resources", description: "People operations, attendance, and employee services." },
  { key: "ACCOUNTS", name: "Accounts", description: "Accounts and reporting operations." },
];

const SETTINGS = [
  { key: "location.tracking_interval_seconds", category: "location", value: Math.max(5, Number(process.env.LOCATION_TRACKING_INTERVAL_SECONDS || 5)), description: "Checked-in device sampling target in seconds; current-position heartbeats remain live while movement thresholds reduce duplicate route points." },
  { key: "location.minimum_movement_meters", category: "location", value: Number(process.env.LOCATION_MINIMUM_MOVEMENT_METERS || 25), description: "Minimum movement before persisting another live location point." },
  { key: "location.archive_after_days", category: "location", value: Number(process.env.LOCATION_ARCHIVE_AFTER_DAYS || 90), description: "Move completed location evidence from the hot operational table to the archive after this many days." },
  { key: "location.retention_days", category: "location", value: Number(process.env.LOCATION_RETENTION_DAYS || 730), description: "Permanently retain location evidence for this many days before audited deletion from the archive." },
  { key: "attendance.tracking_enabled", category: "attendance", value: true, description: "Allow foreground-only heartbeat checkpoints after check-in." },
  { key: "attendance.location_off_action", category: "attendance", value: "CHECK_OUT", description: "When a checked-in phone keeps Location off after its 5 reminders, 5 minutes apart: CHECK_OUT ends the work session at the moment Location went off; ALERT only reminds." },
  { key: "chat.location_keywords", category: "chat", value: ["leaving", "going", "arrived", "reached", "location", "client", "office", "mohakhali", "gulshan", "banani", "uttara"], description: "Keywords that suggest attaching a current GPS snapshot to a message." },
  { key: "system.timezone", category: "system", value: "Asia/Dhaka", description: "Business reporting timezone." },
  { key: "mobile.minimum_supported_build", category: "mobile", value: Number(process.env.MINIMUM_FIELD_APP_BUILD || 18), description: "Oldest Android build supported by the current mobile release policy." },
  { key: "mobile.current_app_version", category: "mobile", value: "1.4.0", description: "Current supported Harrington Field application version." },
  { key: "mobile.current_runtime_version", category: "mobile", value: "1.4.0", description: "Current Expo runtime used to classify OTA-compatible devices." },
  { key: "mobile.latest_update_id", category: "mobile", value: "", description: "Latest production Expo update identifier. Empty: no OTA update is required." },
  { key: "mobile.latest_android_apk_url", category: "mobile", value: "https://marketing.harrington.international/downloads/harrington-field.apk", description: "HTTPS download URL for the latest company-signed Android APK." },
  { key: "mobile.update_enforcement", category: "mobile", value: "WARN", description: "WARN reports outdated devices; REQUIRE_UPDATE blocks unsupported native builds after an APK URL is configured." },
];

let bootstrapped = false;

export async function ensureEnterpriseDefaults(): Promise<void> {
  if (bootstrapped) return;
  await ensurePermissionDefinitions();
  await Department.bulkWrite(
    DEPARTMENTS.map((department) => ({
      updateOne: {
        filter: { key: department.key },
        update: { $setOnInsert: { id: randomUUID(), ...department, managerUserId: null, status: "ACTIVE" } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  await SystemSetting.bulkWrite(
    SETTINGS.map((setting) => ({
      updateOne: {
        filter: { key: setting.key },
        update: { $setOnInsert: { ...setting, updatedBy: null } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  // This release standardizes live checked-in sampling at five seconds. Align
  // databases created by older releases so administration and runtime status
  // present the same operational contract.
  await SystemSetting.updateOne(
    { key: "location.tracking_interval_seconds" },
    { $set: { value: 5, description: SETTINGS[0].description } },
  );
  const legacyRetention = await SystemSetting.findOne({ key: "location.retention_days" }).lean();
  if (legacyRetention && Number(legacyRetention.value) === 90) {
    await SystemSetting.updateOne(
      { key: "location.retention_days" },
      { $set: { value: 730, description: SETTINGS.find((setting) => setting.key === "location.retention_days")!.description } },
    );
  }
  // Phase 4 introduces Android Telecom/ConnectionService and therefore needs
  // one native build update. Preserve administrator enforcement mode, but move
  // older release metadata to the new runtime so devices are classified as
  // APK-required rather than incorrectly offered an incompatible OTA.
  await SystemSetting.updateOne(
    { key: "mobile.minimum_supported_build", value: { $lt: 18 } },
    { $set: { value: 18, description: SETTINGS.find((setting) => setting.key === "mobile.minimum_supported_build")!.description } },
  );
  await SystemSetting.updateOne(
    { key: "mobile.current_app_version", value: "1.3.2" },
    { $set: { value: "1.4.0", description: SETTINGS.find((setting) => setting.key === "mobile.current_app_version")!.description } },
  );
  await SystemSetting.updateOne(
    { key: "mobile.current_runtime_version", value: "1.3.2" },
    { $set: { value: "1.4.0", description: SETTINGS.find((setting) => setting.key === "mobile.current_runtime_version")!.description } },
  );
  bootstrapped = true;
}
