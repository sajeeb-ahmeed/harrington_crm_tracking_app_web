package com.harrington.field

import android.content.Context
import android.os.Handler
import com.facebook.react.ReactApplication
import expo.modules.apploader.HeadlessAppLoader
import expo.modules.core.interfaces.Consumer

/**
 * Starts the app's JavaScript when Android delivers a position while the app
 * is not running (after an update, a restart, or freed memory).
 *
 * It replaces Expo's own loader, which treats such a start as short-lived:
 * after each position it closed the app again, or, when the employee had opened
 * it in the meantime, forgot the running app. Later positions then waited for
 * an app that was already there, and none was recorded until the next restart.
 * Here a background start is an ordinary start: the same instance records every
 * position and is reused when the employee opens the app.
 */
class WorkSessionAppLoader : HeadlessAppLoader {
  override fun loadApp(
    context: Context,
    params: HeadlessAppLoader.Params?,
    alreadyRunning: Runnable?,
    callback: Consumer<Boolean>?,
  ) {
    // The position is already queued and is handed over as soon as the
    // JavaScript registers. Never report a failure through the callback: Expo
    // answers that by cancelling location tracking for good.
    val host = (context.applicationContext as? ReactApplication)?.reactHost ?: return
    Handler(context.mainLooper).post { host.start() }
  }

  override fun invalidateApp(appScopeKey: String?): Boolean = false

  override fun isRunning(appScopeKey: String?): Boolean = false
}
