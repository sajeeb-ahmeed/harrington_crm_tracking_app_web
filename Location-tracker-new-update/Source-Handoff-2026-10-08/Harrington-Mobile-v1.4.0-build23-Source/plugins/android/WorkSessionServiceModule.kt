package com.harrington.field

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
    LocationOffAlert.refresh(reactApplicationContext.applicationContext)
    WorkSessionPulse.schedule(reactApplicationContext.applicationContext)
    promise.resolve(true)
  }

  @ReactMethod
  fun getAlertStatus(promise: Promise) {
    val context = reactApplicationContext.applicationContext
    promise.resolve(Arguments.createMap().apply {
      putBoolean("notificationsEnabled", LocationOffAlert.notificationsOn(context))
      putDouble("locationOffSince", LocationOffAlert.offSince(context).toDouble())
      putInt("locationOffReminders", LocationOffAlert.reminders(context))
      putBoolean("locationOffExpired", LocationOffAlert.expired(context))
    })
  }

  @ReactMethod
  fun openNotificationSettings(promise: Promise) {
    promise.resolve(
      (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && tryStart(
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
          .putExtra(Settings.EXTRA_APP_PACKAGE, reactApplicationContext.packageName),
      )) || tryStart(
        Intent(
          Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
          Uri.parse("package:${reactApplicationContext.packageName}"),
        ),
      ),
    )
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
    // Some OEM builds remove one or both of these system screens. An uncaught
    // ActivityNotFoundException here used to crash the app during sign-in.
    val opened = tryStart(
      Intent(
        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
        Uri.parse("package:${reactApplicationContext.packageName}"),
      ),
    ) || tryStart(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) ||
      tryStart(
        Intent(
          Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
          Uri.parse("package:${reactApplicationContext.packageName}"),
        ),
      )
    promise.resolve(opened && isBatteryOptimizationExempt())
  }

  @ReactMethod
  fun openApplicationSettings(promise: Promise) {
    promise.resolve(
      tryStart(
        Intent(
          Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
          Uri.parse("package:${reactApplicationContext.packageName}"),
        ),
      ),
    )
  }

  private fun tryStart(intent: Intent): Boolean {
    return try {
      val activity = reactApplicationContext.currentActivity
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        reactApplicationContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
      true
    } catch (_: Exception) {
      false
    }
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
