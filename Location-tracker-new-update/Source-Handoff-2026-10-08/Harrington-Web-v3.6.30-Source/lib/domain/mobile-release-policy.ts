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

const defaults: MobileReleasePolicy = {
  minimumBuild: config.minimumFieldAppBuild,
  currentAppVersion: "1.4.0",
  currentRuntimeVersion: "1.4.0",
  latestUpdateId: "01a0ec73-a4db-7edc-856e-77e0e2e5d2c2",
  androidApkUrl: "https://expo.dev/artifacts/eas/H8FYBPqOm4FDe-EYIq9H9RN2gom7xUyrQLP1WJS5o10.apk",
  enforcement: "WARN",
};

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
  return {
    minimumBuild: Number.isInteger(minimum) && minimum > 0 ? minimum : defaults.minimumBuild,
    currentAppVersion: nullable("mobile.current_app_version", defaults.currentAppVersion) ?? defaults.currentAppVersion,
    currentRuntimeVersion: nullable("mobile.current_runtime_version", defaults.currentRuntimeVersion) ?? defaults.currentRuntimeVersion,
    latestUpdateId: nullable("mobile.latest_update_id", defaults.latestUpdateId),
    androidApkUrl: nullable("mobile.latest_android_apk_url", defaults.androidApkUrl),
    enforcement: enforcement === "REQUIRE_UPDATE" ? "REQUIRE_UPDATE" : "WARN",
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
  const runtimeMismatch = runtimeKnown && input.runtimeVersion !== policy.currentRuntimeVersion;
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
