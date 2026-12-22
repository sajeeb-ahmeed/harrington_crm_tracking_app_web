package com.harrington.field

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import java.text.DateFormat
import java.util.Date

/**
 * Tells a checked-in employee that the phone's Location is off: at once, then
 * every five minutes, five times in all. Five minutes after the last one the
 * phone reports that the reminders are used up and the server ends the work
 * session. Nothing else causes a reminder, least of all missing internet.
 *
 * JavaScript is asleep in the background and push messages need a working
 * connection, so this talks to Android directly.
 */
object LocationOffAlert {
  // A channel keeps its sound and vibration for ever once created, so a change
  // of behaviour needs a new id. "work-session-alerts" belonged to 1.5.4.
  const val CHANNEL = "location-off-v2"
  private const val NOTIFICATION_ID = 28_001
  private const val REMIND_EVERY_MS = 5 * 60_000L
  private const val MAX_REMINDERS = 5
  // Alarms are not exact on every phone; a few seconds early still counts.
  private const val TOLERANCE_MS = 15_000L
  // Stored, because Android may restart the app between two reminders.
  private const val KEY_OFF_SINCE = "locationOffSince"
  private const val KEY_REMINDERS = "locationOffReminders"
  private const val KEY_LAST_REMINDER = "locationOffLastReminder"

  fun install(context: Context) {
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(receiverContext: Context, intent: Intent) {
        refresh(context)
        // Tell the server now, in either direction, and switch at once between
        // the one-minute and the three-minute rhythm.
        if (WorkSessionPulse.active(context)) WorkSessionPulse.run(context)
        WorkSessionPulse.schedule(context)
      }
    }
    ContextCompat.registerReceiver(
      context, receiver, IntentFilter(LocationManager.MODE_CHANGED_ACTION), ContextCompat.RECEIVER_NOT_EXPORTED,
    )
    refresh(context)
    WorkSessionPulse.schedule(context)
  }

  fun locationOn(context: Context) =
    LocationManagerCompat.isLocationEnabled(context.getSystemService(LocationManager::class.java))

  private fun permitted(context: Context) =
    listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
      .any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }

  /** True while a checked-in phone cannot be located. */
  fun blocked(context: Context) = WorkSessionPulse.active(context) && !(locationOn(context) && permitted(context))

  /** When the current interruption began, or 0. */
  fun offSince(context: Context) =
    if (blocked(context)) WorkSessionPulse.preferences(context).getLong(KEY_OFF_SINCE, 0L) else 0L

  /** Reminders shown during the current interruption. */
  fun reminders(context: Context) =
    if (blocked(context)) WorkSessionPulse.preferences(context).getInt(KEY_REMINDERS, 0) else 0

  /** True once the last reminder has had its five minutes as well. */
  fun expired(context: Context) = reminders(context) >= MAX_REMINDERS && intervalPassed(context)

  // Counted on the clock that runs since the phone started: changing the time
  // of day cannot shorten it. It restarts at zero after a reboot.
  private fun intervalPassed(context: Context): Boolean {
    val last = WorkSessionPulse.preferences(context).getLong(KEY_LAST_REMINDER, 0L)
    val now = SystemClock.elapsedRealtime()
    return now < last || now - last >= REMIND_EVERY_MS - TOLERANCE_MS
  }

  fun notificationsOn(context: Context): Boolean {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
    val channel = context.getSystemService(NotificationManager::class.java).getNotificationChannel(CHANNEL)
    return channel == null || channel.importance != NotificationManager.IMPORTANCE_NONE
  }

  @Synchronized
  fun refresh(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    val preferences = WorkSessionPulse.preferences(context)
    if (!blocked(context)) {
      if (preferences.contains(KEY_OFF_SINCE)) {
        preferences.edit().remove(KEY_OFF_SINCE).remove(KEY_REMINDERS).remove(KEY_LAST_REMINDER).apply()
      }
      manager.cancel(NOTIFICATION_ID)
      return
    }
    val shown = preferences.getInt(KEY_REMINDERS, 0)
    if (shown >= MAX_REMINDERS || (shown > 0 && !intervalPassed(context))) return
    val since = preferences.getLong(KEY_OFF_SINCE, System.currentTimeMillis())
    preferences.edit()
      .putLong(KEY_OFF_SINCE, since)
      .putInt(KEY_REMINDERS, shown + 1)
      .putLong(KEY_LAST_REMINDER, SystemClock.elapsedRealtime())
      .apply()
    show(context, manager, since, shown + 1)
  }

  private fun show(context: Context, manager: NotificationManager, since: Long, number: Int) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "Location is off", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Reminds you while you are checked in and the phone's Location is off."
          enableVibration(true)
          vibrationPattern = longArrayOf(0, 600, 300, 600, 300, 900)
        },
      )
    }
    val services = !locationOn(context)
    val target = if (services) Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
      else Intent(context, MainActivity::class.java)
    val open = PendingIntent.getActivity(
      context, NOTIFICATION_ID, target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val time = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(since))
    val title = (if (services) "Turn on Location now" else "Allow Location for Harrington Field") + " ($number/$MAX_REMINDERS)"
    val text = if (number < MAX_REMINDERS) {
      "Location বন্ধ, $time থেকে কাজ রেকর্ড হচ্ছে না। চালু করতে এখানে চাপুন।\nYour work has not been recorded since $time. Tap to turn it on."
    } else {
      "শেষ নোটিফিকেশন: ৫ মিনিটের মধ্যে Location চালু না করলে চেক-আউট হয়ে যাবে।\nLast reminder: you will be checked out in 5 minutes unless you turn on Location."
    }
    manager.notify(
      NOTIFICATION_ID,
      NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(android.R.drawable.ic_menu_mylocation)
        .setContentTitle(title)
        .setContentText(text.substringBefore('\n'))
        .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        .setPriority(NotificationCompat.PRIORITY_MAX)
        .setCategory(NotificationCompat.CATEGORY_ALARM)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setDefaults(NotificationCompat.DEFAULT_SOUND)
        .setVibrate(longArrayOf(0, 600, 300, 600, 300, 900))
        .setOngoing(true)
        .setContentIntent(open)
        .build(),
    )
  }
}

/**
 * A heartbeat that does not depend on GPS. Tracking normally wakes up when
 * Android delivers a position; with Location off none arrives, so the phone
 * went silent and looked the same as one that was switched off.
 */
object WorkSessionPulse {
  private const val REQUEST = 28_002
  private const val BLOCKED_EVERY_MS = 60_000L
  private const val NORMAL_EVERY_MS = 3 * 60_000L

  fun preferences(context: Context) =
    context.getSharedPreferences(WorkSessionRecoveryReceiver.PREFERENCES_NAME, Context.MODE_PRIVATE)

  fun active(context: Context) =
    preferences(context).getBoolean(WorkSessionRecoveryReceiver.KEY_WORK_SESSION_ACTIVE, false)

  fun schedule(context: Context) {
    val alarms = context.getSystemService(AlarmManager::class.java)
    val intent = PendingIntent.getBroadcast(
      context, REQUEST, Intent(context, WorkSessionPulseReceiver::class.java),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    if (!active(context)) {
      alarms.cancel(intent)
      return
    }
    val at = SystemClock.elapsedRealtime() + if (LocationOffAlert.blocked(context)) BLOCKED_EVERY_MS else NORMAL_EVERY_MS
    try {
      // Exact alarms need no extra permission once the phone lets the app run
      // in the background; otherwise Android may deliver them a little late.
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
        alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, intent)
      } else {
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, intent)
      }
    } catch (_: SecurityException) {
      alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, intent)
    }
  }

  fun run(context: Context) {
    try {
      context.startService(Intent(context, WorkSessionPulseService::class.java))
      HeadlessJsTaskService.acquireWakeLockNow(context)
    } catch (_: Exception) {
      // Android refused a background start. The reminder above still shows and
      // the next alarm tries again.
    }
  }
}

class WorkSessionPulseReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    if (!WorkSessionPulse.active(app)) return
    LocationOffAlert.refresh(app)
    WorkSessionPulse.run(app)
    WorkSessionPulse.schedule(app)
  }
}

class WorkSessionPulseService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?) =
    HeadlessJsTaskConfig("HarringtonWorkSessionPulse", Arguments.createMap(), 50_000L, true)

  // Never let Android replay an old pulse later from the background.
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    super.onStartCommand(intent, flags, startId)
    return START_NOT_STICKY
  }
}
