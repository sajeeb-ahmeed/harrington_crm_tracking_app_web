const fs = require("node:fs");
const path = require("node:path");

// Firebase identity for push notifications. Kept out of Git; the release
// script refuses to publish a build without it.
const googleServicesFile = path.join(__dirname, "google-services.json");

/** @type {import('expo/config').ExpoConfig} */
const baseConfig = {
  name: "Harrington Field",
  slug: "harrington-field",
  owner: "mohamedsajib",
  version: "1.5.8",
  orientation: "portrait",
  scheme: "harrington-field",
  userInterfaceStyle: "light",
  icon: "./assets/icon.png",
  ios: {
    bundleIdentifier: "com.harrington.field",
    buildNumber: "25",
    supportsTablet: true,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        "Shows your position to your manager while you are checked in.",
      NSLocationAlwaysAndWhenInUseUsageDescription:
        "Records your work location in the background only while you are checked in, per your team's tracking policy.",
      UIBackgroundModes: ["location"],
      NSMicrophoneUsageDescription:
        "Allows voice messages and audio calls only when you start or accept them.",
    },
  },
  android: {
    package: "com.harrington.field",
    versionCode: 32,
    allowBackup: false,
    ...(fs.existsSync(googleServicesFile) ? { googleServicesFile: "./google-services.json" } : {}),
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#F4F7F5",
    },
    permissions: [
      "ACCESS_FINE_LOCATION",
      "ACCESS_COARSE_LOCATION",
      // Lets the app's own requests use mobile data while Wi-Fi has no internet.
      "CHANGE_NETWORK_STATE",
      "ACCESS_BACKGROUND_LOCATION",
      "FOREGROUND_SERVICE",
      "FOREGROUND_SERVICE_LOCATION",
      "FOREGROUND_SERVICE_MICROPHONE",
      "POST_NOTIFICATIONS",
      "RECORD_AUDIO",
      "RECEIVE_BOOT_COMPLETED",
      "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
      "REQUEST_INSTALL_PACKAGES",
      "UPDATE_PACKAGES_WITHOUT_USER_ACTION",
      "VIBRATE",
      "MANAGE_OWN_CALLS",
      "USE_FULL_SCREEN_INTENT",
      "BIND_TELECOM_CONNECTION_SERVICE",
    ],
    blockedPermissions: [
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.CAMERA",
    ],
  },
  plugins: [
    "expo-asset",
    "expo-font",
    [
      "expo-splash-screen",
      {
        // Android 12+ masks the system splash artwork as an app icon. A wide
        // wordmark is therefore clipped on some OEM launchers. Keep the native
        // splash to the square Harrington mark and show the full wordmark in
        // the controlled React boot screen below.
        image: "./assets/adaptive-icon.png",
        imageWidth: 148,
        resizeMode: "contain",
        backgroundColor: "#F4F7F5",
      },
    ],
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "Shows your position to your manager while you are checked in.",
        locationAlwaysAndWhenInUsePermission:
          "Records your work location in the background only while you are checked in, per your team's tracking policy.",
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission:
          "Allow Harrington Field to access a photo only when you choose a profile picture or chat attachment.",
        cameraPermission: false,
      },
    ],
    ["expo-secure-store", { configureAndroidBackup: true }],
    "expo-sqlite",
    [
      "expo-notifications",
      {
        "color": "#0E5B43"
      }
    ],
    [
      "expo-audio",
      {
        "microphonePermission": "Allow Harrington Field to use the microphone only for voice messages and calls that you start or accept."
      }
    ],
    "expo-video",
    "@config-plugins/react-native-webrtc",
    "@config-plugins/react-native-callkeep",
    "./plugins/withProductionAndroidHardening",
  ],
};

module.exports = ({ config }) => {
  const projectId =
    process.env.EAS_PROJECT_ID?.trim() ||
    "1ad5f42c-4e37-487d-86ee-a1c59d3bc6ba";
  const buildProfile = process.env.EAS_BUILD_PROFILE?.trim() || "local";
  const runtimeVersionOverride =
    process.env.EXPO_RUNTIME_VERSION_OVERRIDE?.trim() || null;
  const updateChannel =
    process.env.EXPO_UPDATES_CHANNEL?.trim() ||
    (buildProfile === "production" || buildProfile === "production-apk"
      ? "production"
      : buildProfile === "preview"
        ? "preview"
        : "development");

  return {
    ...config,
    ...baseConfig,
    runtimeVersion: runtimeVersionOverride || {
      policy: "appVersion",
    },
    updates: {
      enabled: true,
      url: `https://u.expo.dev/${projectId}`,
      checkAutomatically: "ON_LOAD",
      fallbackToCacheTimeout: 0,
      requestHeaders: {
        "expo-channel-name": updateChannel,
      },
    },
    extra: {
      ...(config.extra || {}),
      build: {
        profile: buildProfile,
        updateChannel,
      },
      ...(projectId ? { eas: { projectId } } : {}),
    },
  };
};
