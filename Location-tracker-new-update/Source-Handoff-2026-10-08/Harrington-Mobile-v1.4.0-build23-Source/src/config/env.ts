import Constants from "expo-constants";

export const ENV = {
  APP_VERSION: "1.4.0",
  // Read the installed binary identity, not the OTA bundle's build-time value.
  // This keeps build 18 and build 19 reporting their real APK version while
  // both remain compatible with the shared runtime 1.4.0 update channel.
  BUILD_NUMBER: Constants.androidManifest?.versionCode ?? 23,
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
