package com.stoqwise.smsgateway.sms

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.telephony.SmsManager
import com.stoqwise.smsgateway.data.GatewayPreferences
import com.stoqwise.smsgateway.model.ActivityLogEntry
import com.stoqwise.smsgateway.model.GatewayProtocol
import com.stoqwise.smsgateway.model.ReportOutcomeRequest
import com.stoqwise.smsgateway.model.SmsJob
import com.stoqwise.smsgateway.network.GatewayApiClient

object SmsDispatchEngine {

    const val ACTION_SMS_SENT = "com.stoqwise.smsgateway.SMS_SENT"
    const val ACTION_SMS_DELIVERED = "com.stoqwise.smsgateway.SMS_DELIVERED"

    const val EXTRA_MESSAGE_ID = "extra_message_id"
    const val EXTRA_RECIPIENT = "extra_recipient"
    const val EXTRA_PART_INDEX = "extra_part_index"
    const val EXTRA_TOTAL_PARTS = "extra_total_parts"
    const val EXTRA_SIM_SLOT = "extra_sim_slot"
    const val EXTRA_SIM_CARRIER = "extra_sim_carrier"

    fun dispatchJob(
        context: Context,
        prefs: GatewayPreferences,
        apiClient: GatewayApiClient,
        job: SmsJob
    ) {
        if (prefs.hasAlreadyDispatched(job.id)) {
            prefs.appendActivity(
                ActivityLogEntry(
                    id = job.id,
                    timestampMs = System.currentTimeMillis(),
                    recipient = job.recipient,
                    status = "deduplicated",
                    detail = "Skipped duplicate local dispatch for already-queued message"
                )
            )
            return
        }

        if (!SimHelper.hasSendSmsPermission(context)) {
            apiClient.reportJobResult(
                prefs.serverBaseUrl,
                prefs.deviceToken,
                ReportOutcomeRequest(
                    messageId = job.id,
                    outcome = "failed",
                    errorCode = "MISSING_SEND_SMS_PERMISSION",
                    errorMessage = "Android SEND_SMS permission is not granted on this phone."
                )
            )
            prefs.incrementCounter("failed")
            return
        }

        if (!GatewayProtocol.isValidRecipientPhone(job.recipient)) {
            apiClient.reportJobResult(
                prefs.serverBaseUrl,
                prefs.deviceToken,
                ReportOutcomeRequest(
                    messageId = job.id,
                    outcome = "failed",
                    errorCode = "INVALID_RECIPIENT_E164",
                    errorMessage = "Recipient phone must be in E.164 international format.",
                    permanentFailure = true
                )
            )
            prefs.incrementCounter("failed")
            return
        }

        val sims = SimHelper.getActiveSimSlots(context)
        val chosenSim = sims.firstOrNull { it.slotIndex == prefs.selectedSimSlot } ?: sims.firstOrNull()
        val simSlotLabel = chosenSim?.let { "SIM ${it.slotIndex + 1}" } ?: "SIM ${prefs.selectedSimSlot + 1}"
        val simCarrier = chosenSim?.carrierName ?: "Default SIM"

        val smsManager = resolveSmsManager(context, chosenSim?.subscriptionId)
        val parts = smsManager.divideMessage(job.message)
        if (parts.isNullOrEmpty()) {
            apiClient.reportJobResult(
                prefs.serverBaseUrl,
                prefs.deviceToken,
                ReportOutcomeRequest(
                    messageId = job.id,
                    outcome = "failed",
                    errorCode = "EMPTY_SMS_BODY",
                    errorMessage = "SMS message body divided into zero parts.",
                    permanentFailure = true
                )
            )
            prefs.incrementCounter("failed")
            return
        }

        prefs.markDispatched(job.id)
        SmsStatusReceiver.registerMultipartExpectation(job.id, parts.size)

        val sentIntents = ArrayList<PendingIntent>(parts.size)
        val deliveredIntents = ArrayList<PendingIntent>(parts.size)

        for (index in parts.indices) {
            val sentIntent = Intent(context, SmsStatusReceiver::class.java).apply {
                action = ACTION_SMS_SENT
                data = Uri.parse("stoqwise://sms/sent/${job.id}/$index")
                putExtra(EXTRA_MESSAGE_ID, job.id)
                putExtra(EXTRA_RECIPIENT, job.recipient)
                putExtra(EXTRA_PART_INDEX, index)
                putExtra(EXTRA_TOTAL_PARTS, parts.size)
                putExtra(EXTRA_SIM_SLOT, simSlotLabel)
                putExtra(EXTRA_SIM_CARRIER, simCarrier)
            }
            val deliveredIntent = Intent(context, SmsStatusReceiver::class.java).apply {
                action = ACTION_SMS_DELIVERED
                data = Uri.parse("stoqwise://sms/delivered/${job.id}/$index")
                putExtra(EXTRA_MESSAGE_ID, job.id)
                putExtra(EXTRA_RECIPIENT, job.recipient)
                putExtra(EXTRA_PART_INDEX, index)
                putExtra(EXTRA_TOTAL_PARTS, parts.size)
                putExtra(EXTRA_SIM_SLOT, simSlotLabel)
                putExtra(EXTRA_SIM_CARRIER, simCarrier)
            }

            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val sentReqCode = ("sent:${job.id}:$index").hashCode()
            val deliveredReqCode = ("deliv:${job.id}:$index").hashCode()

            sentIntents.add(PendingIntent.getBroadcast(context, sentReqCode, sentIntent, flags))
            deliveredIntents.add(PendingIntent.getBroadcast(context, deliveredReqCode, deliveredIntent, flags))
        }

        try {
            smsManager.sendMultipartTextMessage(
                job.recipient,
                null,
                parts,
                sentIntents,
                deliveredIntents
            )
            prefs.appendActivity(
                ActivityLogEntry(
                    id = job.id,
                    timestampMs = System.currentTimeMillis(),
                    recipient = job.recipient,
                    status = "handing_off",
                    detail = "Handed ${parts.size} part(s) to $simSlotLabel ($simCarrier)"
                )
            )
        } catch (ex: Exception) {
            apiClient.reportJobResult(
                prefs.serverBaseUrl,
                prefs.deviceToken,
                ReportOutcomeRequest(
                    messageId = job.id,
                    outcome = "failed",
                    errorCode = "SMS_MANAGER_EXCEPTION",
                    errorMessage = ex.message ?: "SmsManager failed to submit SMS",
                    simSlotUsed = simSlotLabel,
                    simCarrier = simCarrier
                )
            )
            prefs.incrementCounter("failed")
            prefs.appendActivity(
                ActivityLogEntry(
                    id = job.id,
                    timestampMs = System.currentTimeMillis(),
                    recipient = job.recipient,
                    status = "failed",
                    detail = ex.message ?: "SmsManager threw an exception"
                )
            )
        }
    }

    @Suppress("DEPRECATION")
    private fun resolveSmsManager(context: Context, subscriptionId: Int?): SmsManager {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val base = context.getSystemService(SmsManager::class.java)
            if (subscriptionId != null && subscriptionId > 0) {
                base.createForSubscriptionId(subscriptionId)
            } else {
                base
            }
        } else {
            if (subscriptionId != null && subscriptionId > 0) {
                SmsManager.getSmsManagerForSubscriptionId(subscriptionId)
            } else {
                SmsManager.getDefault()
            }
        }
    }
}
