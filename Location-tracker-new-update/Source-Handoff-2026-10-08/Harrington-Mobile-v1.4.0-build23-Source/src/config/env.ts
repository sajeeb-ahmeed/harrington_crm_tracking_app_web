import * as Application from "expo-application";

export const ENV = {
  // The installed version. An over-the-air update runs inside an older APK and
  // must keep reporting (and comparing) the version that is really installed.
  APP_VERSION: Application.nativeApplicationVersion || "1.5.4",
  // The build actually installed on the phone (Android versionCode). The old
  // Constants.androidManifest field no longer exists in this Expo SDK, so every
  // install reported the fallback and old and new APKs looked identical to the
  // server. The fallback only applies where the native value is unavailable.
  BUILD_NUMBER: Number.parseInt(Application.nativeBuildVersion ?? "", 10) || 28,
  BASE_URL:
    process.env.EXPO_PUBLIC_BASE_URL?.replace(/\/$/, "") ??
    "",
  SOCKET_PATH: "/socket.io",
  UPLOAD_BATCH_MAX: 300,
  // One fixed GPS request every 10 s (never re-registered at runtime). Uploads
  // are paced separately (20 s moving, 30 s still/low battery): see powerPlan.ts.
  LOCATION_SAMPLE_MS: 10_000,
  UPLOAD_DEBOUNCE_MS: 15_000,
  REFRESH_SKEW: 0.8,
  POLICY_RECHECK_MS: 60_000,
  HEALTH_REPORT_MS: 60_000,
  MAX_TRAIL_AGE_MS: 24 * 60 * 60_000,
} as const;
