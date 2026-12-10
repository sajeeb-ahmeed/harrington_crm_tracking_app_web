const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
} = require("expo/config-plugins");
const fs = require("node:fs/promises");
const path = require("node:path");

const BLOCKED_PERMISSIONS = new Set([
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.READ_EXTERNAL_STORAGE",
  "android.permission.WRITE_EXTERNAL_STORAGE",
  "android.permission.CAMERA",
]);

const RELIABILITY_PERMISSION = "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS";
const RECOVERY_RECEIVER = ".WorkSessionRecoveryReceiver";

module.exports = function withProductionAndroidHardening(config) {
  config = withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    manifest.$ = manifest.$ || {};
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
    await fs.writeFile(
      path.join(sourceDir, "WorkSessionServiceModule.kt"),
      `package com.harrington.field

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.BatteryManager
import android.os.PowerManager
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class WorkSessionServiceModule(
  reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {
  override fun getName() = "HarringtonWorkSessionService"

  private val preferences
    get() = reactApplicationContext.getSharedPreferences(
      WorkSessionRecoveryReceiver.PREFERENCES_NAME,
      Context.MODE_PRIVATE,
    )

  @ReactMethod
  fun stopLocationService(promise: Promise) {
    val intent = Intent().setClassName(
      reactApplicationContext,
      "expo.modules.location.services.LocationTaskService",
    )
    promise.resolve(reactApplicationContext.stopService(intent))
  }

  @ReactMethod
  fun setWorkSessionState(active: Boolean, trackingSessionId: String?, promise: Promise) {
    val now = System.currentTimeMillis()
    preferences.edit()
      .putBoolean(WorkSessionRecoveryReceiver.KEY_WORK_SESSION_ACTIVE, active)
      .putString(WorkSessionRecoveryReceiver.KEY_TRACKING_SESSION_ID, trackingSessionId)
      .putLong(if (active) "lastTrackingActivatedAt" else "lastTrackingStoppedAt", now)
      .apply {
        if (active) putBoolean(WorkSessionRecoveryReceiver.KEY_RECOVERY_PENDING, false)
      }
      .apply()
    promise.resolve(true)
  }

  @ReactMethod
  fun recordComplianceIncident(reason: String, promise: Promise) {
    preferences.edit()
      .putString("lastComplianceIncidentReason", reason.take(120))
      .putLong("lastComplianceIncidentAt", System.currentTimeMillis())
      .apply()
    promise.resolve(true)
  }

  @ReactMethod
  fun acknowledgeProcessExit(timestamp: Double, promise: Promise) {
    preferences.edit().putLong("lastHandledProcessExitAt", timestamp.toLong()).apply()
    promise.resolve(true)
  }

  @ReactMethod
  fun requestBatteryOptimizationExemption(promise: Promise) {
    if (isBatteryOptimizationExempt()) {
      promise.resolve(true)
      return
    }
    try {
      val intent = Intent(
        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
        Uri.parse("package:\${reactApplicationContext.packageName}"),
      ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      reactApplicationContext.startActivity(intent)
      promise.resolve(false)
    } catch (_: Exception) {
      val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      reactApplicationContext.startActivity(fallback)
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun openApplicationSettings(promise: Promise) {
    val intent = Intent(
      Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
      Uri.parse("package:\${reactApplicationContext.packageName}"),
    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    reactApplicationContext.startActivity(intent)
    promise.resolve(true)
  }

  @ReactMethod
  fun getReliabilityStatus(promise: Promise) {
    try {
      val activityManager = reactApplicationContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      val result = Arguments.createMap().apply {
        putBoolean("batteryOptimizationExempt", isBatteryOptimizationExempt())
        putBoolean("backgroundRestricted", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && activityManager.isBackgroundRestricted)
        putBoolean("workSessionActive", preferences.getBoolean(WorkSessionRecoveryReceiver.KEY_WORK_SESSION_ACTIVE, false))
        putString("trackingSessionId", preferences.getString(WorkSessionRecoveryReceiver.KEY_TRACKING_SESSION_ID, null))
        putBoolean("recoveryPending", preferences.getBoolean(WorkSessionRecoveryReceiver.KEY_RECOVERY_PENDING, false))
        putDouble("lastBootAt", preferences.getLong("lastBootAt", 0L).toDouble())
        putDouble("lastPackageReplacedAt", preferences.getLong("lastPackageReplacedAt", 0L).toDouble())
        putDouble("lastRecoverySignalAt", preferences.getLong("lastRecoverySignalAt", 0L).toDouble())
        putDouble("lastTrackingActivatedAt", preferences.getLong("lastTrackingActivatedAt", 0L).toDouble())
        putDouble("lastTrackingStoppedAt", preferences.getLong("lastTrackingStoppedAt", 0L).toDouble())
        putDouble("lastComplianceIncidentAt", preferences.getLong("lastComplianceIncidentAt", 0L).toDouble())
        putDouble("lastHandledProcessExitAt", preferences.getLong("lastHandledProcessExitAt", 0L).toDouble())
        putString("lastComplianceIncidentReason", preferences.getString("lastComplianceIncidentReason", null))
        putInt("androidApiLevel", Build.VERSION.SDK_INT)
        val batteryManager = reactApplicationContext.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        val powerManager = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        putInt("batteryLevelPercent", batteryManager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY))
        putBoolean("powerSaveMode", powerManager.isPowerSaveMode)
        putBoolean("locationServiceRunning", activityManager.getRunningServices(Int.MAX_VALUE).any {
          it.service.className == "expo.modules.location.services.LocationTaskService"
        })
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          activityManager.getHistoricalProcessExitReasons(reactApplicationContext.packageName, 0, 1)
            .firstOrNull()?.let { exit ->
              putMap("lastProcessExit", Arguments.createMap().apply {
                putInt("reason", exit.reason)
                putDouble("timestamp", exit.timestamp.toDouble())
                putInt("importance", exit.importance)
                putString("description", exit.description?.toString()?.take(240))
                putBoolean("userRequested", exit.reason == ApplicationExitInfo.REASON_USER_REQUESTED)
              })
            }
        }
      }
      promise.resolve(result)
    } catch (error: Exception) {
      promise.reject("RELIABILITY_STATUS_FAILED", error)
    }
  }

  private fun isBatteryOptimizationExempt(): Boolean {
    val powerManager = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
    return powerManager.isIgnoringBatteryOptimizations(reactApplicationContext.packageName)
  }
}
`,
      "utf8",
    );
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
  ): List<NativeModule> = listOf(WorkSessionServiceModule(reactContext))

  override fun createViewManagers(
    reactContext: ReactApplicationContext,
  ): List<ViewManager<*, *>> = emptyList()
}
`,
      "utf8",
    );

    const applicationPath = path.join(sourceDir, "MainApplication.kt");
    let application = await fs.readFile(applicationPath, "utf8");
    if (!application.includes("add(WorkSessionServicePackage())")) {
      application = application.replace(
        "PackageList(this).packages.apply {",
        "PackageList(this).packages.apply {\n          add(WorkSessionServicePackage())",
      );
      await fs.writeFile(applicationPath, application, "utf8");
    }
    return config;
  }]);

  return config;
};
