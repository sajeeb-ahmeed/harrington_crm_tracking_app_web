import * as Application from "expo-application";

export const ENV = {
  APP_VERSION: "1.5.0",
  // The build actually installed on the phone (Android versionCode). The old
  // Constants.androidManifest field no longer exists in this Expo SDK, so every
  // install reported the fallback and old and new APKs looked identical to the
  // server. The fallback only applies where the native value is unavailable.
  BUILD_NUMBER: Number.parseInt(Application.nativeBuildVersion ?? "", 10) || 24,
  BASE_URL:
    process.env.EXPO_PUBLIC_BASE_URL?.replace(/\/$/, "") ??
    "",
  SOCKET_PATH: "/socket.io",
  UPLOAD_BATCH_MAX: 300,
  LOCATION_SAMPLE_MS: 5_000,
  // Points are still sampled every 5 s; they are uploaded together every 15 s.
  // One request every 5 s per phone overloaded the shared host and the per-IP
  // limit on office Wi-Fi / carrier NAT, which made check-in fail for everyone.
  UPLOAD_DEBOUNCE_MS: 15_000,
  REFRESH_SKEW: 0.8,
  POLICY_RECHECK_MS: 60_000,
  HEALTH_REPORT_MS: 30_000,
  MAX_TRAIL_AGE_MS: 24 * 60 * 60_000,
} as const;
