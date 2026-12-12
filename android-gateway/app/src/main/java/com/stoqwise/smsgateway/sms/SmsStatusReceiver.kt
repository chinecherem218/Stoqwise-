package com.stoqwise.smsgateway.sms

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.SmsManager
import com.stoqwise.smsgateway.data.GatewayPreferences
import com.stoqwise.smsgateway.model.ActivityLogEntry
import com.stoqwise.smsgateway.model.GatewayProtocol
import com.stoqwise.smsgateway.model.ReportOutcomeRequest
import com.stoqwise.smsgateway.network.GatewayApiClient
import com.stoqwise.smsgateway.service.GatewayForegroundService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap

class SmsStatusReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val messageId = intent.getStringExtra(SmsDispatchEngine.EXTRA_MESSAGE_ID) ?: return
        val recipient = intent.getStringExtra(SmsDispatchEngine.EXTRA_RECIPIENT) ?: ""
        val partIndex = intent.getIntExtra(SmsDispatchEngine.EXTRA_PART_INDEX, 0)
        val totalParts = intent.getIntExtra(SmsDispatchEngine.EXTRA_TOTAL_PARTS, 1)
        val simSlot = intent.getStringExtra(SmsDispatchEngine.EXTRA_SIM_SLOT)
        val simCarrier = intent.getStringExtra(SmsDispatchEngine.EXTRA_SIM_CARRIER)

        val pendingResult = goAsync()
        val prefs = GatewayPreferences(context)
        val apiClient = GatewayApiClient()
        val code = resultCode

        CoroutineScope(Dispatchers.IO).launch {
            try {
                if (action == SmsDispatchEngine.ACTION_SMS_SENT) {
                    val tracker = sentTrackers.getOrPut(messageId) { MultipartTracker(totalParts) }
                    val allReceived = tracker.record(partIndex, code)
                    if (!allReceived) return@launch
                    sentTrackers.remove(messageId)

                    val codes = tracker.snapshotCodes()
                    val aggregateOutcome = GatewayProtocol.aggregateSentParts(codes, Activity.RESULT_OK)
                    if (aggregateOutcome == "sent") {
                        apiClient.reportJobResult(
                            prefs.serverBaseUrl,
                            prefs.deviceToken,
                            ReportOutcomeRequest(
                                messageId = messageId,
                                outcome = "sent",
                                carrierHandoffRaw = "RESULT_OK carrier handoff accepted (${codes.size} part(s))",
                                simSlotUsed = simSlot,
                                simCarrier = simCarrier
                            )
                        )
                        prefs.incrementCounter("sent")
                        prefs.appendActivity(
                            ActivityLogEntry(
                                id = messageId,
                                timestampMs = System.currentTimeMillis(),
                                recipient = recipient,
                                status = "sent",
                                detail = "Sent to carrier ($simSlot · delivery confirmation pending)"
                            )
                        )
                    } else {
                        val failedCode = codes.firstOrNull { it != Activity.RESULT_OK } ?: -1
                        val (errKey, errDesc, perm) = mapSmsError(failedCode)
                        apiClient.reportJobResult(
                            prefs.serverBaseUrl,
                            prefs.deviceToken,
                            ReportOutcomeRequest(
                                messageId = messageId,
                                outcome = "failed",
                                errorCode = errKey,
                                errorMessage = errDesc,
                                carrierHandoffRaw = "SmsManager errorCode=$failedCode",
                                simSlotUsed = simSlot,
                                simCarrier = simCarrier,
                                permanentFailure = perm
                            )
                        )
                        prefs.incrementCounter("failed")
                        prefs.appendActivity(
                            ActivityLogEntry(
                                id = messageId,
                                timestampMs = System.currentTimeMillis(),
                                recipient = recipient,
                                status = "failed",
                                detail = errDesc
                            )
                        )
                    }
                } else if (action == SmsDispatchEngine.ACTION_SMS_DELIVERED) {
                    val tracker = deliveredTrackers.getOrPut(messageId) { MultipartTracker(totalParts) }
                    val allReceived = tracker.record(partIndex, code)
                    if (!allReceived) return@launch
                    deliveredTrackers.remove(messageId)

                    if (tracker.snapshotCodes().all { it == Activity.RESULT_OK }) {
                        apiClient.reportJobResult(
                            prefs.serverBaseUrl,
                            prefs.deviceToken,
                            ReportOutcomeRequest(
                                messageId = messageId,
                                outcome = "delivered",
                                carrierHandoffRaw = "SMS_DELIVERED carrier receipt confirmed",
                                simSlotUsed = simSlot,
                                simCarrier = simCarrier
                            )
                        )
                        prefs.incrementCounter("delivered")
                        prefs.appendActivity(
                            ActivityLogEntry(
                                id = messageId,
                                timestampMs = System.currentTimeMillis(),
                                recipient = recipient,
                                status = "delivered",
                                detail = "Delivered receipt confirmed by mobile network"
                            )
                        )
                    }
                }
            } finally {
                GatewayForegroundService.syncStateSnapshot(context)
                pendingResult.finish()
            }
        }
    }

    private fun mapSmsError(code: Int): Triple<String, String, Boolean> = when (code) {
        SmsManager.RESULT_ERROR_NO_SERVICE ->
            Triple("NO_SERVICE", "SIM has no cellular service signal.", false)
        SmsManager.RESULT_ERROR_RADIO_OFF ->
            Triple("RADIO_OFF", "Cellular radio is off (airplane mode enabled).", false)
        SmsManager.RESULT_ERROR_NULL_PDU ->
            Triple("NULL_PDU", "Carrier rejected malformed SMS PDU.", true)
        SmsManager.RESULT_ERROR_LIMIT_EXCEEDED ->
            Triple("ANDROID_RATE_LIMIT", "Android OS SMS rate limit reached for this phone.", false)
        SmsManager.RESULT_ERROR_SHORT_CODE_NOT_ALLOWED,
        SmsManager.RESULT_ERROR_SHORT_CODE_NEVER_ALLOWED ->
            Triple("SHORT_CODE_BLOCKED", "Short code SMS not allowed on this SIM.", true)
        else ->
            Triple("GENERIC_FAILURE", "Carrier handoff failed (code $code).", false)
    }

    private class MultipartTracker(private val expectedParts: Int) {
        private val results = ConcurrentHashMap<Int, Int>()

        @Synchronized
        fun record(partIndex: Int, resultCode: Int): Boolean {
            results[partIndex] = resultCode
            return results.size >= expectedParts.coerceAtLeast(1)
        }

        fun snapshotCodes(): List<Int> = results.entries.sortedBy { it.key }.map { it.value }
    }

    companion object {
        private val sentTrackers = ConcurrentHashMap<String, MultipartTracker>()
        private val deliveredTrackers = ConcurrentHashMap<String, MultipartTracker>()

        fun registerMultipartExpectation(messageId: String, totalParts: Int) {
            sentTrackers[messageId] = MultipartTracker(totalParts)
            deliveredTrackers[messageId] = MultipartTracker(totalParts)
        }
    }
}
