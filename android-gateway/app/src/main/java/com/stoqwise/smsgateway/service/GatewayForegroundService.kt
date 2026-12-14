package com.stoqwise.smsgateway.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.stoqwise.smsgateway.BuildConfig
import com.stoqwise.smsgateway.MainActivity
import com.stoqwise.smsgateway.R
import com.stoqwise.smsgateway.data.GatewayPreferences
import com.stoqwise.smsgateway.model.GatewayRuntimeState
import com.stoqwise.smsgateway.model.HeartbeatRequest
import com.stoqwise.smsgateway.network.GatewayApiClient
import com.stoqwise.smsgateway.sms.SimHelper
import com.stoqwise.smsgateway.sms.SmsDispatchEngine
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

class GatewayForegroundService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var loopJob: Job? = null
    private lateinit var prefs: GatewayPreferences
    private lateinit var connectivityManager: ConnectivityManager
    private val apiClient = GatewayApiClient()
    @Volatile
    private var networkWakeSignal: CompletableDeferred<Unit>? = null

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            networkWakeSignal?.complete(Unit)
        }
    }

    override fun onCreate() {
        super.onCreate()
        prefs = GatewayPreferences(applicationContext)
        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        registerNetworkCallback()
        createNotificationChannel()
        syncStateSnapshot(applicationContext, serviceRunning = true)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            prefs.pollingEnabled = false
            networkWakeSignal?.complete(Unit)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            syncStateSnapshot(applicationContext, serviceRunning = false)
            return START_NOT_STICKY
        }

        if (!prefs.isPaired) {
            stopSelf()
            syncStateSnapshot(applicationContext, serviceRunning = false)
            return START_NOT_STICKY
        }

        prefs.pollingEnabled = true
        startForeground(NOTIFICATION_ID, buildNotification("Connected · Polling SIM SMS queue"))
        GatewayPollWorker.schedule(applicationContext)

        if (loopJob?.isActive != true) {
            loopJob = serviceScope.launch {
                runPollingLoop()
            }
        }
        return START_STICKY
    }

    private suspend fun runPollingLoop() {
        var lastHeartbeatSentAt = 0L
        var consecutiveErrors = 0
        var lastNotice = ""

        while (serviceScope.isActive && prefs.isPaired && prefs.pollingEnabled) {
            if (!isNetworkConnected()) {
                val offlineMsg = "Waiting for internet connection to resume polling"
                if (lastNotice != "offline") {
                    updateNotification("Offline · Waiting for reconnect")
                    lastNotice = "offline"
                }
                syncStateSnapshot(
                    applicationContext,
                    serviceRunning = true,
                    lastError = offlineMsg
                )
                waitWithNetworkWake(20_000L)
                lastHeartbeatSentAt = 0L
                continue
            }

            val now = System.currentTimeMillis()
            if (now - lastHeartbeatSentAt >= 45_000L) {
                val sims = SimHelper.getActiveSimSlots(applicationContext)
                val (ok, err) = apiClient.sendHeartbeat(
                    prefs.serverBaseUrl,
                    prefs.deviceToken,
                    HeartbeatRequest(
                        selectedSimSlot = prefs.selectedSimSlot,
                        simSlots = sims,
                        smsPermissionGranted = SimHelper.hasSendSmsPermission(applicationContext),
                        phonePermissionGranted = SimHelper.hasReadPhoneStatePermission(applicationContext),
                        batteryOptimizationIgnored = SimHelper.isBatteryOptimizationIgnored(applicationContext),
                        batteryLevel = SimHelper.getBatteryLevel(applicationContext),
                        networkType = SimHelper.getNetworkType(applicationContext),
                        appVersion = BuildConfig.VERSION_NAME
                    )
                )
                lastHeartbeatSentAt = System.currentTimeMillis()
                if (ok) {
                    mutableState.value = mutableState.value.copy(
                        lastHeartbeatMs = lastHeartbeatSentAt,
                        lastError = null
                    )
                } else {
                    mutableState.value = mutableState.value.copy(lastError = err)
                }
            }

            val poll = apiClient.pollNextJob(prefs.serverBaseUrl, prefs.deviceToken)
            val polledAt = System.currentTimeMillis()
            if (poll.statusCode == 401) {
                prefs.clearPairing()
                mutableState.value = mutableState.value.copy(
                    isPaired = false,
                    serviceRunning = false,
                    lastError = "Device disconnected by portal"
                )
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                break
            }

            if (poll.success) {
                consecutiveErrors = 0
                if (lastNotice != "online") {
                    updateNotification("Connected · Polling SIM SMS queue")
                    lastNotice = "online"
                }
                if (poll.job != null) {
                    updateNotification("Dispatching SMS to ${poll.job.recipient}...")
                    SmsDispatchEngine.dispatchJob(applicationContext, prefs, apiClient, poll.job)
                    syncStateSnapshot(applicationContext, serviceRunning = true, lastPollMs = polledAt, lastError = null)
                    updateNotification("Connected · Polling SIM SMS queue")
                    delay(1_200L)
                } else {
                    syncStateSnapshot(
                        applicationContext,
                        serviceRunning = true,
                        lastPollMs = polledAt,
                        lastError = poll.reason
                    )
                    delay(4_500L)
                }
            } else {
                consecutiveErrors = (consecutiveErrors + 1).coerceAtMost(4)
                val backoffMs = when (consecutiveErrors) {
                    1 -> 6_000L
                    2 -> 12_000L
                    3 -> 20_000L
                    else -> 30_000L
                }
                if (lastNotice != "retrying") {
                    updateNotification("Reconnecting to STOQWISE gateway...")
                    lastNotice = "retrying"
                }
                syncStateSnapshot(
                    applicationContext,
                    serviceRunning = true,
                    lastPollMs = polledAt,
                    lastError = poll.error ?: "Temporary connection issue. Retrying..."
                )
                waitWithNetworkWake(backoffMs)
            }
        }
    }

    private suspend fun waitWithNetworkWake(timeoutMs: Long) {
        val signal = CompletableDeferred<Unit>()
        networkWakeSignal = signal
        withTimeoutOrNull(timeoutMs) {
            signal.await()
        }
        if (networkWakeSignal === signal) {
            networkWakeSignal = null
        }
    }

    private fun registerNetworkCallback() {
        val req = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        runCatching { connectivityManager.registerNetworkCallback(req, networkCallback) }
    }

    private fun isNetworkConnected(): Boolean {
        val active = connectivityManager.activeNetwork ?: return false
        val caps = connectivityManager.getNetworkCapabilities(active) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    override fun onDestroy() {
        runCatching { connectivityManager.unregisterNetworkCallback(networkCallback) }
        networkWakeSignal?.complete(Unit)
        loopJob?.cancel()
        syncStateSnapshot(applicationContext, serviceRunning = false)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun updateNotification(text: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        runCatching { nm.notify(NOTIFICATION_ID, buildNotification(text)) }
    }

    private fun buildNotification(statusText: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_gateway)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(statusText)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.gateway_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.gateway_channel_desc)
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    companion object {
        private const val CHANNEL_ID = "stoqwise_gateway_channel"
        private const val NOTIFICATION_ID = 7104
        const val ACTION_START = "com.stoqwise.smsgateway.START_SERVICE"
        const val ACTION_STOP = "com.stoqwise.smsgateway.STOP_SERVICE"

        private val mutableState = MutableStateFlow(GatewayRuntimeState())
        val runtimeState: StateFlow<GatewayRuntimeState> = mutableState.asStateFlow()

        fun start(context: Context) {
            val intent = Intent(context, GatewayForegroundService::class.java).apply {
                action = ACTION_START
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (ex: Exception) {
                // Android 12-15 / OEM ROMs (MIUI, HiOS, XOS, ColorOS) may block background FGS start; WorkManager stays active
                GatewayPollWorker.schedule(context)
                syncStateSnapshot(
                    context,
                    serviceRunning = false,
                    lastError = "Background start paused by Android/OEM policy; WorkManager fallback active (${ex.javaClass.simpleName})"
                )
            }
        }

        fun stop(context: Context) {
            val intent = Intent(context, GatewayForegroundService::class.java).apply {
                action = ACTION_STOP
            }
            runCatching { context.startService(intent) }
        }

        fun syncStateSnapshot(
            context: Context,
            serviceRunning: Boolean = mutableState.value.serviceRunning,
            lastPollMs: Long = mutableState.value.lastPollMs,
            lastError: String? = mutableState.value.lastError
        ) {
            val prefs = GatewayPreferences(context)
            val (sent, delivered, failed) = prefs.getTodayCounts()
            val sims = SimHelper.getActiveSimSlots(context)
            mutableState.value = mutableState.value.copy(
                isPaired = prefs.isPaired,
                serverBaseUrl = prefs.serverBaseUrl,
                deviceId = prefs.deviceId,
                deviceName = prefs.deviceName,
                serviceRunning = serviceRunning && prefs.isPaired,
                selectedSimSlot = prefs.selectedSimSlot,
                simSlots = sims,
                lastPollMs = lastPollMs,
                lastError = lastError,
                sentTodayCount = sent,
                deliveredTodayCount = delivered,
                failedTodayCount = failed,
                recentActivity = prefs.getRecentActivity()
            )
        }
    }
}
