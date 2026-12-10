import { SystemSetting } from "@/db/models";
import { config } from "@/lib/env";

export type MobileReleasePolicy = {
  minimumBuild: number;
  currentAppVersion: string;
  currentRuntimeVersion: string;
  latestUpdateId: string | null;
  androidApkUrl: string | null;
  enforcement: "WARN" | "REQUIRE_UPDATE";
};

// Fresh start with Harrington Field 1.5.0 (build 24): older builds are
// refused (see server.ts). Environment values win over saved settings so the
// VPS .env is the single place to change them.
const envText = (name: string) => process.env[name]?.trim() || null;
const defaults: MobileReleasePolicy = {
  minimumBuild: config.minimumFieldAppBuild,
  currentAppVersion: envText("MOBILE_CURRENT_APP_VERSION") || "1.5.0",
  currentRuntimeVersion: envText("MOBILE_CURRENT_RUNTIME_VERSION") || "1.5.0",
  latestUpdateId: null,
  androidApkUrl: envText("MOBILE_ANDROID_APK_URL"),
  enforcement: envText("MOBILE_UPDATE_ENFORCEMENT")?.toUpperCase() === "WARN" ? "WARN" : "REQUIRE_UPDATE",
};

/** Compares dotted versions ("1.10.0" > "1.9.2"). */
export function compareVersions(left: string, right: string): number {
  const a = left.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const b = right.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference > 0 ? 1 : -1;
  }
  return 0;
}
const newerVersion = (left: string, right: string) => (compareVersions(left, right) >= 0 ? left : right);

export async function getMobileReleasePolicy(): Promise<MobileReleasePolicy> {
  const rows = await SystemSetting.find({ key: { $in: [
    "mobile.minimum_supported_build",
    "mobile.current_app_version",
    "mobile.current_runtime_version",
    "mobile.latest_update_id",
    "mobile.latest_android_apk_url",
    "mobile.update_enforcement",
  ] } }).lean();
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const minimum = Number(values.get("mobile.minimum_supported_build") ?? defaults.minimumBuild);
  const enforcement = String(values.get("mobile.update_enforcement") ?? defaults.enforcement).toUpperCase();
  const nullable = (key: string, fallback: string | null) => {
    const value = String(values.get(key) ?? fallback ?? "").trim();
    return value || null;
  };
  const savedMinimum = Number.isInteger(minimum) && minimum > 0 ? minimum : defaults.minimumBuild;
  const savedEnforcement: MobileReleasePolicy["enforcement"] = enforcement === "WARN" ? "WARN" : "REQUIRE_UPDATE";
  return {
    // A stale saved setting can never lower the floor set in the environment.
    minimumBuild: Math.max(savedMinimum, defaults.minimumBuild),
    // A stale saved "1.4.0" must never tell a 1.5.0 app it is outdated.
    currentAppVersion: newerVersion(nullable("mobile.current_app_version", defaults.currentAppVersion) ?? defaults.currentAppVersion, defaults.currentAppVersion),
    currentRuntimeVersion: newerVersion(nullable("mobile.current_runtime_version", defaults.currentRuntimeVersion) ?? defaults.currentRuntimeVersion, defaults.currentRuntimeVersion),
    latestUpdateId: nullable("mobile.latest_update_id", defaults.latestUpdateId),
    androidApkUrl: defaults.androidApkUrl || nullable("mobile.latest_android_apk_url", null),
    enforcement: envText("MOBILE_UPDATE_ENFORCEMENT") ? defaults.enforcement : savedEnforcement,
  };
}

export function assessMobileRelease(input: {
  buildNumber?: number | null;
  runtimeVersion?: string | null;
  updateId?: string | null;
}, policy: MobileReleasePolicy) {
  const buildKnown = Number.isInteger(input.buildNumber);
  const buildTooOld = buildKnown && Number(input.buildNumber) < policy.minimumBuild;
  const runtimeKnown = Boolean(input.runtimeVersion?.trim());
  // Only an OLDER runtime needs a new APK; a newer app is never told to downgrade.
  const runtimeMismatch = runtimeKnown && compareVersions(String(input.runtimeVersion), policy.currentRuntimeVersion) < 0;
  const nativeUpdateRequired = buildTooOld || runtimeMismatch;
  const otaCurrent = Boolean(policy.latestUpdateId && input.updateId === policy.latestUpdateId);
  const otaPending = !nativeUpdateRequired && Boolean(policy.latestUpdateId) && !otaCurrent;
  return {
    buildKnown,
    nativeUpdateRequired,
    otaCurrent,
    otaPending,
    compliant: !nativeUpdateRequired && (!policy.latestUpdateId || otaCurrent),
    action: nativeUpdateRequired ? "INSTALL_APK" as const : otaPending ? "APPLY_OTA" as const : "CURRENT" as const,
  };
}
