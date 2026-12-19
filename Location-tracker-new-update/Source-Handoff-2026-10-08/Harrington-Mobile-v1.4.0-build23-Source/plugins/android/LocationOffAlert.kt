package com.harrington.field

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.location.LocationManager
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat

/**
 * Tells a checked-in employee at once when the phone's Location switch goes
 * off. JavaScript is usually asleep in the background then, and push messages
 * need a working connection, so this listens to Android directly.
 */
object LocationOffAlert {
  private const val CHANNEL = "work-session-alerts"
  private const val NOTIFICATION_ID = 28_001

  fun install(context: Context) {
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(receiverContext: Context, intent: Intent) = refresh(context)
    }
    ContextCompat.registerReceiver(
      context, receiver, IntentFilter(LocationManager.MODE_CHANGED_ACTION), ContextCompat.RECEIVER_NOT_EXPORTED,
    )
    refresh(context)
  }

  private fun refresh(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    val locationOn = LocationManagerCompat.isLocationEnabled(context.getSystemService(LocationManager::class.java))
    val checkedIn = context.getSharedPreferences(WorkSessionRecoveryReceiver.PREFERENCES_NAME, Context.MODE_PRIVATE)
      .getBoolean(WorkSessionRecoveryReceiver.KEY_WORK_SESSION_ACTIVE, false)
    if (locationOn || !checkedIn) {
      manager.cancel(NOTIFICATION_ID)
      return
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "Work session alerts", NotificationManager.IMPORTANCE_HIGH),
      )
    }
    val openSettings = PendingIntent.getActivity(
      context, NOTIFICATION_ID, Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS), PendingIntent.FLAG_IMMUTABLE,
    )
    manager.notify(
      NOTIFICATION_ID,
      NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(android.R.drawable.ic_menu_mylocation)
        .setContentTitle("Turn on Location")
        .setContentText("Your work session is not being recorded. Tap to turn Location on.")
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setContentIntent(openSettings)
        .build(),
    )
  }
}
