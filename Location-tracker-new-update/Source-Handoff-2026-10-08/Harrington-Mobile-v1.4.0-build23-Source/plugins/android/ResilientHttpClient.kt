package com.harrington.field

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.NoRouteToHostException
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.Dns
import okhttp3.EventListener
import okhttp3.OkHttpClient
import okhttp3.Protocol
import org.json.JSONObject

/**
 * HTTP client for every fetch() in the app.
 *
 * React Native's default client has no timeouts and keeps one shared HTTP/2
 * connection. When that connection dies silently (Wi-Fi to mobile data, or a
 * carrier dropping an idle connection), aborting a request only resets its
 * stream: the dead connection stays in the pool and every later sign-in,
 * check-in and retry is sent into it. With HTTP/1.1 an aborted request closes
 * its socket, so the retry always opens a new connection on the current network.
 *
 * Any network: a Wi-Fi that stays connected without working internet kept
 * phones silent for an hour (DNS failures and timeouts, while mobile data was
 * available). After repeated failures on Wi-Fi the app's own requests go over
 * mobile data for a while; the rest of the phone stays on Wi-Fi. When the
 * phone's DNS cannot find our server, a backup lookup over HTTPS is used.
 */
object ResilientHttpClient : OkHttpClientFactory {
  private const val TAG = "HarringtonHttp"
  // Requests still running this long after a network change are stuck on the old one.
  private const val HANDOVER_GRACE_MS = 3_000L
  private const val FAILURES_BEFORE_MOBILE_DATA = 3
  // Then Wi-Fi is tried again.
  private const val MOBILE_DATA_HOLD_MS = 10 * 60_000L
  private const val MOBILE_DATA_REQUEST_TIMEOUT_MS = 15_000
  private const val NOTICE_EVERY_MS = 60 * 60_000L
  private const val NOTICE_CHANNEL = "network-v1"
  private const val NOTICE_ID = 28_101

  // Longer than the 30 s upload pace (so tracking reuses its connection), short
  // enough that carriers have not dropped the idle connection yet.
  private val pool = ConnectionPool(5, 45, TimeUnit.SECONDS)
  private val dispatcher = Dispatcher()
  private val handler = Handler(Looper.getMainLooper())
  private var currentNetwork: Network? = null

  private var appContext: Context? = null
  private var connectivity: ConnectivityManager? = null
  /** Mobile data the app's requests use while Wi-Fi has no working internet. */
  @Volatile private var mobileData: Network? = null
  private var mobileDataCallback: ConnectivityManager.NetworkCallback? = null
  private var requestingMobileData = false
  private var failures = 0
  private var lastNoticeAt = 0L
  private val releaseMobileData = Runnable { useDefaultNetwork("Trying Wi-Fi again.") }

  private fun evictLater() = dispatcher.executorService.execute { pool.evictAll() }

  private val events = object : EventListener() {
    override fun callFailed(call: Call, ioe: IOException) {
      pool.evictAll()
      onRequestFailed(ioe)
    }

    override fun callEnd(call: Call) = onRequestSucceeded()
  }

  /** Opens sockets on mobile data while it is in use, otherwise on the phone's default network. */
  private val routedSockets = object : SocketFactory() {
    private fun base(): SocketFactory = mobileData?.socketFactory ?: SocketFactory.getDefault()
    override fun createSocket(): Socket = base().createSocket()
    override fun createSocket(host: String, port: Int): Socket = base().createSocket(host, port)
    override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket =
      base().createSocket(host, port, localHost, localPort)
    override fun createSocket(host: InetAddress, port: Int): Socket = base().createSocket(host, port)
    override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress, localPort: Int): Socket =
      base().createSocket(address, port, localAddress, localPort)
  }

  private val routedDns = object : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
      val network = mobileData
      try {
        val found = if (network != null) network.getAllByName(hostname).toList() else Dns.SYSTEM.lookup(hostname)
        if (found.isEmpty()) throw UnknownHostException(hostname)
        if (BackupDns.covers(hostname)) BackupDns.remember(hostname, found)
        return found
      } catch (error: UnknownHostException) {
        if (!BackupDns.covers(hostname)) throw error
        val backup = BackupDns.lookup(hostname, network)
        if (backup.isEmpty()) throw error
        Log.i(TAG, "Phone DNS could not find $hostname; using the backup lookup.")
        return backup
      }
    }
  }

  override fun createNewNetworkModuleClient(): OkHttpClient =
    OkHttpClientProvider.createClientBuilder()
      .protocols(listOf(Protocol.HTTP_1_1))
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(60, TimeUnit.SECONDS)
      .writeTimeout(60, TimeUnit.SECONDS)
      .connectionPool(pool)
      .dispatcher(dispatcher)
      .socketFactory(routedSockets)
      .dns(routedDns)
      .eventListener(events)
      .build()

  /** Call before React Native starts. */
  fun install(context: Context) {
    appContext = context.applicationContext
    OkHttpClientProvider.setOkHttpClientFactory(this)
    try {
      connectivity = context.getSystemService(ConnectivityManager::class.java)
      connectivity?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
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
    // A new network may work; give it a chance before using mobile data again.
    if (mobileData != null || requestingMobileData) useDefaultNetwork("The phone changed network.")
    failures = 0
    val running = dispatcher.runningCalls()
    Log.i(TAG, "Default network changed; reconnecting (${running.size} request(s) in flight).")
    // Closing sockets can write to the network, which is not allowed on every thread.
    evictLater()
    if (running.isNotEmpty()) {
      handler.postDelayed({
        dispatcher.executorService.execute { running.forEach(Call::cancel) }
      }, HANDOVER_GRACE_MS)
    }
  }

  @Synchronized
  private fun onRequestSucceeded() {
    failures = 0
  }

  @Synchronized
  private fun onRequestFailed(error: IOException) {
    // Our own cancels (network change, JavaScript time limits) say nothing about the network.
    if (error.message == "Canceled") return
    val networkFault = error is UnknownHostException || error is SocketTimeoutException ||
      error is ConnectException || error is NoRouteToHostException
    if (!networkFault) return
    failures += 1
    if (failures < FAILURES_BEFORE_MOBILE_DATA || mobileData != null || requestingMobileData) return
    if (!defaultIsWifi()) return
    requestMobileData()
  }

  private fun defaultIsWifi(): Boolean = try {
    val manager = connectivity
    val capabilities = manager?.getNetworkCapabilities(manager.activeNetwork)
    capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
  } catch (error: RuntimeException) {
    false
  }

  @Synchronized
  private fun requestMobileData() {
    val manager = connectivity ?: return
    requestingMobileData = true
    Log.i(TAG, "Wi-Fi requests keep failing; asking for mobile data.")
    val request = NetworkRequest.Builder()
      .addTransportType(NetworkCapabilities.TRANSPORT_CELLULAR)
      .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      .build()
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) = onMobileDataAvailable(this, network)
      override fun onLost(network: Network) {
        if (mobileData == network) useDefaultNetwork("Mobile data was lost.")
      }
      override fun onUnavailable() = onMobileDataUnavailable(this)
    }
    mobileDataCallback = callback
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.requestNetwork(request, callback, MOBILE_DATA_REQUEST_TIMEOUT_MS)
      } else {
        manager.requestNetwork(request, callback)
        handler.postDelayed({ if (mobileData == null && mobileDataCallback === callback) onMobileDataUnavailable(callback) },
          MOBILE_DATA_REQUEST_TIMEOUT_MS.toLong())
      }
    } catch (error: RuntimeException) {
      // No permission or no mobile radio: Wi-Fi stays the only way.
      Log.w(TAG, "Mobile data cannot be requested.", error)
      mobileDataCallback = null
      requestingMobileData = false
    }
  }

  @Synchronized
  private fun onMobileDataAvailable(callback: ConnectivityManager.NetworkCallback, network: Network) {
    if (mobileDataCallback !== callback) return
    mobileData = network
    requestingMobileData = false
    failures = 0
    Log.i(TAG, "Using mobile data for the app's requests while Wi-Fi has no internet.")
    evictLater()
    handler.removeCallbacks(releaseMobileData)
    handler.postDelayed(releaseMobileData, MOBILE_DATA_HOLD_MS)
  }

  @Synchronized
  private fun onMobileDataUnavailable(callback: ConnectivityManager.NetworkCallback) {
    if (mobileDataCallback !== callback) return
    try { connectivity?.unregisterNetworkCallback(callback) } catch (_: RuntimeException) {}
    mobileDataCallback = null
    requestingMobileData = false
    failures = 0
    Log.i(TAG, "Mobile data is not available (switched off or no signal).")
    showMobileDataNotice()
  }

  @Synchronized
  private fun useDefaultNetwork(reason: String) {
    handler.removeCallbacks(releaseMobileData)
    val callback = mobileDataCallback
    mobileDataCallback = null
    requestingMobileData = false
    if (callback != null) {
      try { connectivity?.unregisterNetworkCallback(callback) } catch (_: RuntimeException) {}
    }
    if (mobileData != null) {
      mobileData = null
      Log.i(TAG, "Back on the phone's default network. $reason")
      evictLater()
    }
  }

  /** Once an hour while checked in: Wi-Fi has no internet and mobile data is off. */
  private fun showMobileDataNotice() {
    val context = appContext ?: return
    val now = System.currentTimeMillis()
    if (now - lastNoticeAt < NOTICE_EVERY_MS || !AppUpdater.isCheckedIn(context)) return
    lastNoticeAt = now
    try {
      val manager = context.getSystemService(NotificationManager::class.java) ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.createNotificationChannel(NotificationChannel(NOTICE_CHANNEL, "Internet connection", NotificationManager.IMPORTANCE_DEFAULT))
      }
      val open = PendingIntent.getActivity(
        context, NOTICE_ID,
        Intent(Settings.ACTION_WIRELESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
      val text = "Wi‑Fi-তে ইন্টারনেট নেই। কাজের লোকেশন পাঠাতে মোবাইল ডেটা চালু করুন।\nThis Wi‑Fi has no internet. Turn on mobile data so your work location can be sent."
      manager.notify(
        NOTICE_ID,
        NotificationCompat.Builder(context, NOTICE_CHANNEL)
          .setSmallIcon(android.R.drawable.stat_sys_warning)
          .setContentTitle("Turn on mobile data")
          .setContentText(text.substringBefore('\n'))
          .setStyle(NotificationCompat.BigTextStyle().bigText(text))
          .setAutoCancel(true)
          .setContentIntent(open)
          .build(),
      )
    } catch (error: RuntimeException) {
      Log.w(TAG, "Mobile data notice could not be shown.", error)
    }
  }
}

/**
 * Finds our own server's address over HTTPS (Cloudflare, then Google) when the
 * phone's DNS fails, and remembers the last good answer. Only our own domain
 * is looked up this way.
 */
internal object BackupDns {
  private const val TAG = "HarringtonDns"
  private const val OWN_DOMAIN = "harrington.international"
  private const val ANSWER_TTL_MS = 5 * 60_000L
  private val resolvers = listOf(
    "https://1.1.1.1/dns-query?type=A&name=",
    "https://8.8.8.8/resolve?type=A&name=",
  )
  private data class Answer(val addresses: List<InetAddress>, val at: Long)
  private val known = ConcurrentHashMap<String, Answer>()

  fun covers(hostname: String) = hostname == OWN_DOMAIN || hostname.endsWith(".$OWN_DOMAIN")

  fun remember(hostname: String, addresses: List<InetAddress>) {
    known[hostname] = Answer(addresses, System.currentTimeMillis())
  }

  fun lookup(hostname: String, network: Network?): List<InetAddress> {
    val recent = known[hostname]
    if (recent != null && System.currentTimeMillis() - recent.at < ANSWER_TTL_MS) return recent.addresses
    for (resolver in resolvers) {
      try {
        val url = URL(resolver + hostname)
        val connection = (if (network != null) network.openConnection(url) else url.openConnection()) as HttpURLConnection
        connection.connectTimeout = 4_000
        connection.readTimeout = 4_000
        connection.setRequestProperty("Accept", "application/dns-json")
        try {
          if (connection.responseCode != 200) continue
          val body = connection.inputStream.bufferedReader().use { it.readText() }
          val answers = JSONObject(body).optJSONArray("Answer") ?: continue
          val addresses = (0 until answers.length())
            .map { answers.getJSONObject(it) }
            .filter { it.optInt("type") == 1 }
            .mapNotNull { runCatching { InetAddress.getByName(it.getString("data")) }.getOrNull() }
          if (addresses.isNotEmpty()) {
            remember(hostname, addresses)
            return addresses
          }
        } finally {
          connection.disconnect()
        }
      } catch (error: Exception) {
        Log.w(TAG, "Backup lookup failed at ${resolver.substringBefore("/dns").substringBefore("/resolve")}.", error)
      }
    }
    // Last resort: the last address that worked, however old. Our server's address rarely changes.
    return recent?.addresses ?: emptyList()
  }
}
