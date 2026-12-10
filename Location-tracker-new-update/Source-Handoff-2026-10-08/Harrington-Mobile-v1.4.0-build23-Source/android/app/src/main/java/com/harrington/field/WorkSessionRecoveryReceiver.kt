package com.harrington.field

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
