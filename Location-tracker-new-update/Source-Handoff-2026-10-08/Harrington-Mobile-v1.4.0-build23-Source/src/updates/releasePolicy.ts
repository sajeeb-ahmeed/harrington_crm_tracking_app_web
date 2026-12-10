import * as Updates from "expo-updates";
import { ENV } from "../config/env";

export type MobileReleaseDecision = {
  updateRequired: boolean;
  policy: {
    minimumBuild: number;
    currentAppVersion: string;
    currentRuntimeVersion: string;
    androidApkUrl: string | null;
    enforcement: "WARN" | "REQUIRE_UPDATE";
  };
  assessment: {
    nativeUpdateRequired: boolean;
    otaPending: boolean;
    otaCurrent: boolean;
    action: "INSTALL_APK" | "APPLY_OTA" | "CURRENT";
  };
};

export async function checkMobileReleasePolicy(): Promise<MobileReleaseDecision | null> {
  if (!ENV.BASE_URL) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6_000);
  try {
    const response = await fetch(`${ENV.BASE_URL}/api/mobile/release`, {
      headers: {
        Accept: "application/json",
        "X-Harrington-App-Version": ENV.APP_VERSION,
        "X-Harrington-Build-Number": String(ENV.BUILD_NUMBER),
        "X-Harrington-Runtime-Version": Updates.runtimeVersion ?? ENV.APP_VERSION,
        "X-Harrington-Update-Id": Updates.updateId ?? "",
      },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.json() as MobileReleaseDecision;
  } catch {
    // A release-policy outage must never block the embedded offline-capable app.
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
