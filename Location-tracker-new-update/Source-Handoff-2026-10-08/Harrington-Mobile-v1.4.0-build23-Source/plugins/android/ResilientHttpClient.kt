package com.harrington.field

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.EventListener
import okhttp3.OkHttpClient
import okhttp3.Protocol

/**
 * HTTP client for every fetch() in the app.
 *
 * React Native's default client has no timeouts and keeps one shared HTTP/2
 * connection. When that connection dies silently (Wi-Fi to mobile data, or a
 * carrier dropping an idle connection), aborting a request only resets its
 * stream: the dead connection stays in the pool and every later sign-in,
 * check-in and retry is sent into it. With HTTP/1.1 an aborted request closes
 * its socket, so the retry always opens a new connection on the current network.
 */
object ResilientHttpClient : OkHttpClientFactory {
  private const val TAG = "HarringtonHttp"
  // Requests still running this long after a network change are stuck on the old one.
  private const val HANDOVER_GRACE_MS = 3_000L

  // Longer than the 30 s upload pace (so tracking reuses its connection), short
  // enough that carriers have not dropped the idle connection yet.
  private val pool = ConnectionPool(5, 45, TimeUnit.SECONDS)
  private val dispatcher = Dispatcher()
  private val handler = Handler(Looper.getMainLooper())
  private var currentNetwork: Network? = null

  private val evictOnFailure = object : EventListener() {
    override fun callFailed(call: Call, ioe: IOException) = pool.evictAll()
  }

  override fun createNewNetworkModuleClient(): OkHttpClient =
    OkHttpClientProvider.createClientBuilder()
      .protocols(listOf(Protocol.HTTP_1_1))
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(60, TimeUnit.SECONDS)
      .writeTimeout(60, TimeUnit.SECONDS)
      .connectionPool(pool)
      .dispatcher(dispatcher)
      .eventListener(evictOnFailure)
      .build()

  /** Call before React Native starts. */
  fun install(context: Context) {
    OkHttpClientProvider.setOkHttpClientFactory(this)
    try {
      context.getSystemService(ConnectivityManager::class.java)
        ?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
          override fun onAvailable(network: Network) = onDefaultNetwork(network)
        })
    } catch (error: RuntimeException) {
      // Timeouts and HTTP/1.1 still recover; only the instant handover is lost.
      Log.w(TAG, "Network changes cannot be observed.", error)
    }
  }

  @Synchronized
  private fun onDefaultNetwork(network: Network) {
    val changed = currentNetwork != null && currentNetwork != network
    currentNetwork = network
    if (!changed) return
    val running = dispatcher.runningCalls()
    Log.i(TAG, "Default network changed; reconnecting (${running.size} request(s) in flight).")
    // Closing sockets can write to the network, which is not allowed on every thread.
    dispatcher.executorService.execute { pool.evictAll() }
    if (running.isNotEmpty()) {
      handler.postDelayed({
        dispatcher.executorService.execute { running.forEach(Call::cancel) }
      }, HANDOVER_GRACE_MS)
    }
  }
}
