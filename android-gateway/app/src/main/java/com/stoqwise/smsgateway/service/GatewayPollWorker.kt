package com.stoqwise.smsgateway.service

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.stoqwise.smsgateway.BuildConfig
import com.stoqwise.smsgateway.data.GatewayPreferences
import com.stoqwise.smsgateway.model.HeartbeatRequest
import com.stoqwise.smsgateway.network.GatewayApiClient
import com.stoqwise.smsgateway.sms.SimHelper
import com.stoqwise.smsgateway.sms.SmsDispatchEngine
import java.util.concurrent.TimeUnit

class GatewayPollWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val prefs = GatewayPreferences(applicationContext)
        if (!prefs.isPaired || !prefs.pollingEnabled) {
            return Result.success()
        }

        val apiClient = GatewayApiClient()
        apiClient.sendHeartbeat(
            prefs.serverBaseUrl,
            prefs.deviceToken,
            HeartbeatRequest(
                selectedSimSlot = prefs.selectedSimSlot,
                simSlots = SimHelper.getActiveSimSlots(applicationContext),
                smsPermissionGranted = SimHelper.hasSendSmsPermission(applicationContext),
                phonePermissionGranted = SimHelper.hasReadPhoneStatePermission(applicationContext),
                batteryOptimizationIgnored = SimHelper.isBatteryOptimizationIgnored(applicationContext),
                batteryLevel = SimHelper.getBatteryLevel(applicationContext),
                networkType = SimHelper.getNetworkType(applicationContext),
                appVersion = BuildConfig.VERSION_NAME
            )
        )

        // Drain up to 5 waiting jobs per WorkManager wake cycle if foreground service was paused by OS
        repeat(5) {
            val poll = apiClient.pollNextJob(prefs.serverBaseUrl, prefs.deviceToken)
            if (poll.statusCode == 401) {
                prefs.clearPairing()
                return Result.success()
            }
            val job = poll.job ?: return Result.success()
            SmsDispatchEngine.dispatchJob(applicationContext, prefs, apiClient, job)
        }
        return Result.success()
    }

    companion object {
        private const val WORK_NAME = "stoqwise_gateway_periodic_poll"

        fun schedule(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val work = PeriodicWorkRequestBuilder<GatewayPollWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                work
            )
        }
    }
}
