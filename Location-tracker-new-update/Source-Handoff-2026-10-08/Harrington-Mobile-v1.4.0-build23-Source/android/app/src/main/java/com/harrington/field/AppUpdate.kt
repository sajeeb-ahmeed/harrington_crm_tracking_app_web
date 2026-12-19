package com.harrington.field

import android.app.ActivityManager
import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.util.concurrent.Executors

/**
 * Updates this directly distributed (non-Play) app from inside the app.
 *
 * Android only accepts an update signed with the same key and with a higher
 * versionCode, so a wrong or tampered file can never replace the app. Nothing
 * is installed while the employee is checked in: an install restarts the app
 * and would interrupt location tracking.
 */
internal object AppUpdater {
  private const val TAG = "HarringtonUpdate"
  private const val PREFERENCES = "harrington_app_update"
  private const val JOB_ID = 27_001
  private const val FOLDER = "updates"
  private const val AUTO_RETRY_MS = 6 * 60 * 60_000L
  private val VERSION = Regex("^\\d{1,4}(\\.\\d{1,4}){1,3}$")
  private val worker = Executors.newSingleThreadExecutor()

  data class Status(val state: String, val progress: Int = 0)

  private fun prefs(context: Context) = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
  private fun downloads(context: Context) = context.getSystemService(DownloadManager::class.java)
  private fun folder(context: Context) = context.getExternalFilesDir(FOLDER)
  private fun fileName(version: String) = "harrington-field-$version.apk"

  fun lastError(context: Context): String? = prefs(context).getString("error", null)

  fun isCheckedIn(context: Context): Boolean =
    context.getSharedPreferences(WorkSessionRecoveryReceiver.PREFERENCES_NAME, Context.MODE_PRIVATE)
      .getBoolean(WorkSessionRecoveryReceiver.KEY_WORK_SESSION_ACTIVE, false)

  fun canInstall(context: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

  /** Downloads in the background; Android resumes it after a lost connection. */
  @Synchronized
  fun download(context: Context, url: String, version: String, allowMobileData: Boolean) {
    require(url.startsWith("https://")) { "The update link must be secure." }
    require(VERSION.matches(version)) { "The update version is not valid." }
    val saved = prefs(context)
    if (saved.getString("version", null) == version) {
      val state = status(context).state
      if (state == "READY") return
      val widenToMobileData = allowMobileData && !saved.getBoolean("mobileData", false)
      if ((state == "DOWNLOADING" || state == "WAITING") && !widenToMobileData) return
      // A bad file on the server must not be fetched again on every app open.
      val retryDue = System.currentTimeMillis() - saved.getLong("startedAt", 0L) >= AUTO_RETRY_MS
      if (state == "FAILED" && !allowMobileData && !retryDue) return
    }
    clear(context)
    val request = DownloadManager.Request(Uri.parse(url))
      .setTitle("Harrington Field $version")
      .setDescription("Downloading app update")
      .setMimeType("application/vnd.android.package-archive")
      .setAllowedOverMetered(allowMobileData)
      .setAllowedOverRoaming(false)
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
      .setDestinationInExternalFilesDir(context, FOLDER, fileName(version))
    val id = downloads(context).enqueue(request)
    saved.edit().putString("version", version).putLong("id", id).putBoolean("mobileData", allowMobileData)
      .putLong("startedAt", System.currentTimeMillis()).apply()
    scheduleIdleInstall(context)
  }

  fun status(context: Context): Status {
    val saved = prefs(context)
    val version = saved.getString("version", null) ?: return Status("NONE")
    downloads(context).query(DownloadManager.Query().setFilterById(saved.getLong("id", -1L)))?.use { cursor ->
      if (!cursor.moveToFirst()) return Status("NONE")
      val done = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
      val total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
      val progress = if (total > 0) (done * 100 / total).toInt().coerceIn(0, 100) else 0
      return when (cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))) {
        DownloadManager.STATUS_SUCCESSFUL -> if (isValidUpdate(context, version)) Status("READY", 100) else Status("FAILED")
        DownloadManager.STATUS_FAILED -> Status("FAILED", progress)
        DownloadManager.STATUS_RUNNING -> Status("DOWNLOADING", progress)
        // Queued: about to start, or held for Wi-Fi when mobile data was not allowed.
        else -> Status(if (saved.getBoolean("mobileData", false)) "DOWNLOADING" else "WAITING", progress)
      }
    }
    return Status("NONE")
  }

  private fun isValidUpdate(context: Context, version: String): Boolean {
    val file = File(folder(context) ?: return false, fileName(version))
    val candidate = context.packageManager.getPackageArchiveInfo(file.path, 0) ?: return false
    val installed = context.packageManager.getPackageInfo(context.packageName, 0)
    return candidate.packageName == context.packageName &&
      PackageInfoCompat.getLongVersionCode(candidate) > PackageInfoCompat.getLongVersionCode(installed)
  }

  /**
   * Returns why the install cannot start, or "STARTED". [byEmployee] is false
   * for the idle job. Only a required update may install while checked in: the
   * server already refuses the old version then.
   */
  fun install(context: Context, byEmployee: Boolean, required: Boolean): String {
    if (!required && isCheckedIn(context)) return "CHECKED_IN"
    if (!canInstall(context)) return "PERMISSION"
    if (status(context).state != "READY") return "NOT_READY"
    prefs(context).edit().remove("error").putBoolean("byEmployee", byEmployee).apply()
    worker.execute {
      try {
        commit(context)
      } catch (error: Exception) {
        Log.w(TAG, "Update could not be started.", error)
        fail(context, "The update could not be started. Please try again.")
      }
    }
    return "STARTED"
  }

  private fun commit(context: Context) {
    val version = prefs(context).getString("version", null) ?: return
    val file = File(folder(context) ?: return, fileName(version))
    val installer = context.packageManager.packageInstaller
    installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
      setAppPackageName(context.packageName)
      setSize(file.length())
      // Android 12+: an app may update itself without asking again.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
      }
    }
    val id = installer.createSession(params)
    installer.openSession(id).use { session ->
      session.openWrite("base.apk", 0, file.length()).use { output ->
        file.inputStream().use { it.copyTo(output, 256 * 1024) }
        session.fsync(output)
      }
      val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
      val result = PendingIntent.getBroadcast(
        context, id, Intent(context, AppUpdateReceiver::class.java).setAction(AppUpdateReceiver.ACTION_RESULT),
        PendingIntent.FLAG_UPDATE_CURRENT or mutable,
      )
      session.commit(result.intentSender)
    }
  }

  fun onInstallResult(context: Context, intent: Intent) {
    val sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
    when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        val confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
        // The idle job cannot show a dialog; the card in the app offers it instead.
        if (confirm != null && prefs(context).getBoolean("byEmployee", false)) {
          context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } else {
          runCatching { context.packageManager.packageInstaller.abandonSession(sessionId) }
        }
      }
      PackageInstaller.STATUS_SUCCESS -> Unit // onUpdated() runs in the new version.
      PackageInstaller.STATUS_FAILURE_ABORTED -> Unit // The employee chose Cancel.
      else -> {
        Log.w(TAG, "Install failed: $status ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
        fail(
          context,
          when (status) {
            PackageInstaller.STATUS_FAILURE_STORAGE -> "Not enough free storage for the update. Free some space and try again."
            PackageInstaller.STATUS_FAILURE_BLOCKED -> "This phone blocked the update. Allow Harrington Field to install updates, then try again."
            else -> "The phone could not install the update. Please try again."
          },
        )
      }
    }
  }

  /** First run of the new version: remove the file and tell the employee. */
  fun onUpdated(context: Context) {
    val announce = prefs(context).getBoolean("byEmployee", false)
    clear(context)
    context.getSystemService(JobScheduler::class.java).cancel(JOB_ID)
    if (!announce) return
    val manager = context.getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel("app-updates", "App updates", NotificationManager.IMPORTANCE_DEFAULT),
      )
    }
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    manager.notify(
      JOB_ID,
      NotificationCompat.Builder(context, "app-updates")
        .setSmallIcon(android.R.drawable.stat_sys_download_done)
        .setContentTitle("Harrington Field is updated")
        .setContentText("Tap to open the new version.")
        .setContentIntent(PendingIntent.getActivity(context, JOB_ID, open, PendingIntent.FLAG_IMMUTABLE))
        .setAutoCancel(true)
        .build(),
    )
  }

  /** Installs only when nobody is using the phone, a call is not open and work is over. */
  fun installWhenIdle(context: Context) {
    if (prefs(context).getString("version", null) == null) return
    if (context.getSystemService(PowerManager::class.java).isInteractive) return
    if (context.getSystemService(AudioManager::class.java).mode != AudioManager.MODE_NORMAL) return
    Log.i(TAG, "Idle update: ${install(context, byEmployee = false, required = false)}")
  }

  private fun scheduleIdleInstall(context: Context) {
    // Before Android 12 every install needs a tap, so there is nothing to do alone.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    context.getSystemService(JobScheduler::class.java).schedule(
      JobInfo.Builder(JOB_ID, ComponentName(context, AppUpdateJobService::class.java))
        .setPeriodic(30 * 60_000L)
        .setPersisted(true)
        .build(),
    )
  }

  private fun fail(context: Context, message: String) = prefs(context).edit().putString("error", message).apply()

  private fun clear(context: Context) {
    val saved = prefs(context)
    val id = saved.getLong("id", -1L)
    if (id >= 0) runCatching { downloads(context).remove(id) }
    folder(context)?.listFiles()?.forEach { it.delete() }
    saved.edit().clear().apply()
  }
}

class AppUpdateJobService : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    AppUpdater.installWhenIdle(applicationContext)
    return false
  }

  override fun onStopJob(params: JobParameters) = false
}

class AppUpdateReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      ACTION_RESULT -> AppUpdater.onInstallResult(context.applicationContext, intent)
      Intent.ACTION_MY_PACKAGE_REPLACED -> AppUpdater.onUpdated(context.applicationContext)
    }
  }

  companion object {
    const val ACTION_RESULT = "com.harrington.field.APP_UPDATE_RESULT"
  }
}

class AppUpdateModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "HarringtonAppUpdate"

  @ReactMethod
  fun getStatus(promise: Promise) = settle(promise) {
    val status = AppUpdater.status(context)
    Arguments.createMap().apply {
      putString("state", status.state)
      putInt("progress", status.progress)
      putBoolean("canInstall", AppUpdater.canInstall(context))
      putBoolean("checkedIn", AppUpdater.isCheckedIn(context))
      putString("error", AppUpdater.lastError(context))
    }
  }

  @ReactMethod
  fun download(url: String, version: String, allowMobileData: Boolean, promise: Promise) = settle(promise) {
    AppUpdater.download(context, url, version, allowMobileData)
    true
  }

  @ReactMethod
  fun install(required: Boolean, promise: Promise) = settle(promise) {
    AppUpdater.install(context, byEmployee = true, required = required)
  }

  /** Opens "Install unknown apps" for this app; needed once per phone. */
  @ReactMethod
  fun openInstallPermission(promise: Promise) = settle(promise) {
    val app = Uri.parse("package:${context.packageName}")
    val screens = listOfNotNull(
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, app) else null,
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app),
    )
    screens.any { screen ->
      runCatching { context.startActivity(screen.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
    }
  }

  private fun settle(promise: Promise, work: () -> Any?) {
    try {
      promise.resolve(work())
    } catch (error: Exception) {
      promise.reject("APP_UPDATE_FAILED", error.message ?: "The update could not continue.", error)
    }
  }
}
