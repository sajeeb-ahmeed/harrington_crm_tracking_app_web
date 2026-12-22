const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
} = require("expo/config-plugins");
const fs = require("node:fs/promises");
const path = require("node:path");

// Expo finds this class by the name written in the manifest, which R8 cannot
// see, so release builds lost it. Whenever Android restarted the app in the
// background (after an update, or after freeing memory) the first position then
// crashed it, again and again, and nothing was recorded until it was opened.
const KEEP_RULES = `
# Harrington: loaded by name when Android starts the app in the background.
-keep class * implements expo.modules.apploader.HeadlessAppLoader { *; }
-keep interface expo.modules.apploader.HeadlessAppLoader { *; }
`;

const BLOCKED_PERMISSIONS = new Set([
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.READ_EXTERNAL_STORAGE",
  "android.permission.WRITE_EXTERNAL_STORAGE",
  "android.permission.CAMERA",
]);

const RELIABILITY_PERMISSION = "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS";
const RECOVERY_RECEIVER = ".WorkSessionRecoveryReceiver";
const UPDATE_RECEIVER = ".AppUpdateReceiver";
const UPDATE_JOB = ".AppUpdateJobService";
const PULSE_RECEIVER = ".WorkSessionPulseReceiver";
const PULSE_SERVICE = ".WorkSessionPulseService";
const APP_LOADER = "org.unimodules.core.AppLoader#react-native-headless";

module.exports = function withProductionAndroidHardening(config) {
  config = withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    manifest.$ = manifest.$ || {};
    for (const application of manifest.application || []) {
      application.$ = application.$ || {};
      application.$["android:networkSecurityConfig"] = "@xml/network_security_config";
    }
    manifest.$["xmlns:tools"] = manifest.$["xmlns:tools"] || "http://schemas.android.com/tools";
    manifest["uses-permission"] = (manifest["uses-permission"] || []).filter(
      (entry) => !BLOCKED_PERMISSIONS.has(entry?.$?.["android:name"]),
    );
    for (const permission of BLOCKED_PERMISSIONS) {
      manifest["uses-permission"].push({
        $: {
          "android:name": permission,
          "tools:node": "remove",
        },
      });
    }
    if (!(manifest["uses-permission"] || []).some(
      (entry) => entry?.$?.["android:name"] === RELIABILITY_PERMISSION,
    )) {
      manifest["uses-permission"].push({
        $: { "android:name": RELIABILITY_PERMISSION },
      });
    }

    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    application.$["android:usesCleartextTraffic"] = "false";
    application.$["android:allowBackup"] = "false";
    application.receiver = application.receiver || [];
    application.service = application.service || [];
    // Replaces Expo's loader: see plugins/android/WorkSessionAppLoader.kt.
    application["meta-data"] = (application["meta-data"] || []).filter((entry) => entry?.$?.["android:name"] !== APP_LOADER);
    application["meta-data"].push({
      $: { "android:name": APP_LOADER, "android:value": "com.harrington.field.WorkSessionAppLoader", "tools:replace": "android:value" },
    });
    if (!application.receiver.some((entry) => entry?.$?.["android:name"] === UPDATE_RECEIVER)) {
      application.receiver.push({
        $: { "android:name": UPDATE_RECEIVER, "android:enabled": "true", "android:exported": "false" },
        "intent-filter": [{ action: [{ $: { "android:name": "android.intent.action.MY_PACKAGE_REPLACED" } }] }],
      });
    }
    if (!application.service.some((entry) => entry?.$?.["android:name"] === UPDATE_JOB)) {
      application.service.push({
        $: { "android:name": UPDATE_JOB, "android:exported": "false", "android:permission": "android.permission.BIND_JOB_SERVICE" },
      });
    }
    if (!application.receiver.some((entry) => entry?.$?.["android:name"] === PULSE_RECEIVER)) {
      application.receiver.push({ $: { "android:name": PULSE_RECEIVER, "android:enabled": "true", "android:exported": "false" } });
    }
    if (!application.service.some((entry) => entry?.$?.["android:name"] === PULSE_SERVICE)) {
      application.service.push({ $: { "android:name": PULSE_SERVICE, "android:exported": "false" } });
    }
    if (!application.receiver.some((entry) => entry?.$?.["android:name"] === RECOVERY_RECEIVER)) {
      application.receiver.push({
        $: {
          "android:name": RECOVERY_RECEIVER,
          "android:enabled": "true",
          "android:exported": "false",
        },
        "intent-filter": [{
          action: [
            { $: { "android:name": "android.intent.action.BOOT_COMPLETED" } },
            { $: { "android:name": "android.intent.action.MY_PACKAGE_REPLACED" } },
          ],
        }],
      });
    }
    return config;
  });

  config = withAppBuildGradle(config, (config) => {
    if (config.modResults.language !== "groovy") return config;

    if (!config.modResults.contents.includes("bcprov-jdk15to18:1.81")) {
      config.modResults.contents = config.modResults.contents.replace(
        "def projectRoot = rootDir.getAbsoluteFile().getParentFile().getAbsolutePath()",
        `def projectRoot = rootDir.getAbsoluteFile().getParentFile().getAbsolutePath()

// Keep release dependency resolution deterministic and independent of dynamic Maven metadata.
configurations.configureEach {
    resolutionStrategy.force "org.bouncycastle:bcprov-jdk15to18:1.81"
}`,
      );
    }

    config.modResults.contents = config.modResults.contents.replace(
      /\n\s*signingConfig signingConfigs\.debug\n(?=\s*def enableShrinkResources)/,
      "\n            // Release signing is supplied by EAS/Gradle injected credentials.\n",
    );
    return config;
  });

  config = withGradleProperties(config, (config) => {
    const optimizedProperties = {
      EX_DEV_CLIENT_NETWORK_INSPECTOR: "false",
      "android.enableMinifyInReleaseBuilds": "true",
      "android.enableShrinkResourcesInReleaseBuilds": "true",
      "expo.useLegacyPackaging": "true",
      "expo.gif.enabled": "false",
      reactNativeArchitectures: process.env.HARRINGTON_ANDROID_ABIS?.trim() || "armeabi-v7a,arm64-v8a,x86,x86_64",
    };
    config.modResults = config.modResults.filter(
      (entry) => entry.type !== "property" || !(entry.key in optimizedProperties),
    );
    for (const [key, value] of Object.entries(optimizedProperties)) {
      config.modResults.push({ type: "property", key, value });
    }
    return config;
  });

  config = withDangerousMod(config, ["android", async (config) => {
    const sourceDir = path.join(
      config.modRequest.platformProjectRoot,
      "app",
      "src",
      "main",
      "java",
      "com",
      "harrington",
      "field",
    );
    await fs.mkdir(sourceDir, { recursive: true });
    // The module lives as a real Kotlin file next to this plugin. It used to be
    // an inline copy here, which drifted from the fixed source: a cloud build
    // (which regenerates android/) silently shipped the old module.
    for (const file of ["WorkSessionServiceModule.kt", "ResilientHttpClient.kt", "AppUpdate.kt", "LocationOffAlert.kt", "WorkSessionAppLoader.kt"]) {
      await fs.copyFile(path.join(__dirname, "android", file), path.join(sourceDir, file));
    }
    // HTTPS trust: the phone's roots plus the Let's Encrypt roots, which
    // Android 7.0 (this app's minimum) does not ship. Debug builds also allow
    // plain HTTP to a local development server.
    const appSrc = path.join(config.modRequest.platformProjectRoot, "app", "src");
    for (const [from, to] of [
      [["res", "xml", "network_security_config.xml"], ["main", "res", "xml", "network_security_config.xml"]],
      [["res", "raw", "isrg_root_x1.pem"], ["main", "res", "raw", "isrg_root_x1.pem"]],
      [["res", "raw", "isrg_root_x2.pem"], ["main", "res", "raw", "isrg_root_x2.pem"]],
      [["debug", "res", "xml", "network_security_config.xml"], ["debug", "res", "xml", "network_security_config.xml"]],
    ]) {
      const target = path.join(appSrc, ...to);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(path.join(__dirname, "android", ...from), target);
    }
    await fs.writeFile(
      path.join(sourceDir, "WorkSessionRecoveryReceiver.kt"),
      `package com.harrington.field

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class WorkSessionRecoveryReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val now = System.currentTimeMillis()
    val preferences = context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
    preferences.edit().apply {
      when (intent.action) {
        Intent.ACTION_BOOT_COMPLETED -> putLong("lastBootAt", now)
        Intent.ACTION_MY_PACKAGE_REPLACED -> putLong("lastPackageReplacedAt", now)
      }
      putLong("lastRecoverySignalAt", now)
      if (preferences.getBoolean(KEY_WORK_SESSION_ACTIVE, false)) {
        putBoolean(KEY_RECOVERY_PENDING, true)
      }
    }.apply()
  }

  companion object {
    const val PREFERENCES_NAME = "harrington_work_session_reliability"
    const val KEY_WORK_SESSION_ACTIVE = "workSessionActive"
    const val KEY_TRACKING_SESSION_ID = "trackingSessionId"
    const val KEY_RECOVERY_PENDING = "recoveryPending"
  }
}
`,
      "utf8",
    );
    await fs.writeFile(
      path.join(sourceDir, "WorkSessionServicePackage.kt"),
      `package com.harrington.field

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class WorkSessionServicePackage : ReactPackage {
  override fun createNativeModules(
    reactContext: ReactApplicationContext,
  ): List<NativeModule> = listOf(WorkSessionServiceModule(reactContext), AppUpdateModule(reactContext))

  override fun createViewManagers(
    reactContext: ReactApplicationContext,
  ): List<ViewManager<*, *>> = emptyList()
}
`,
      "utf8",
    );

    const rulesPath = path.join(config.modRequest.platformProjectRoot, "app", "proguard-rules.pro");
    const rules = await fs.readFile(rulesPath, "utf8");
    if (!rules.includes("expo.modules.apploader.HeadlessAppLoader")) await fs.writeFile(rulesPath, rules.trimEnd() + "\n" + KEEP_RULES, "utf8");

    const applicationPath = path.join(sourceDir, "MainApplication.kt");
    let application = await fs.readFile(applicationPath, "utf8");
    if (!application.includes("add(WorkSessionServicePackage())")) {
      application = application.replace(
        "PackageList(this).packages.apply {",
        "PackageList(this).packages.apply {\n          add(WorkSessionServicePackage())",
      );
      await fs.writeFile(applicationPath, application, "utf8");
    }
    if (!application.includes("ResilientHttpClient.install(this)")) {
      application = application.replace(
        "    super.onCreate()\n",
        "    super.onCreate()\n    ResilientHttpClient.install(this)\n    LocationOffAlert.install(this)\n",
      );
      if (!application.includes("ResilientHttpClient.install(this)")) {
        throw new Error("MainApplication.kt changed: ResilientHttpClient could not be installed.");
      }
      await fs.writeFile(applicationPath, application, "utf8");
    }
    return config;
  }]);

  return config;
};
