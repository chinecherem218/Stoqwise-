package com.stoqwise.smsgateway.model

import org.json.JSONObject

object GatewayProtocol {
    fun parseQrPairingPayload(raw: String): ParsedQrPairing? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        return try {
            val obj = JSONObject(trimmed)
            val serverUrl = normalizeServerUrl(obj.optString("serverUrl", ""))
            val pairingCode = obj.optString("pairingCode", "").trim().uppercase()
            if (serverUrl.isEmpty() || pairingCode.length < 4) return null
            ParsedQrPairing(serverUrl = serverUrl, pairingCode = pairingCode)
        } catch (_: Exception) {
            null
        }
    }

    fun normalizeServerUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        if (trimmed.isEmpty()) return ""
        return if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
            trimmed
        } else {
            "https://$trimmed"
        }
    }

    fun isValidRecipientPhone(phone: String): Boolean {
        val cleaned = phone.trim()
        return Regex("^\\+[1-9]\\d{6,14}$").matches(cleaned)
    }

    /**
     * Pure aggregation logic for multipart SMS outcome evaluation.
     * Any part failing triggers "failed"; all parts succeeding RESULT_OK reports "sent"
     * (carrier handoff accepted, deliveryConfirmed stays false until SMS_DELIVERED fires).
     */
    fun aggregateSentParts(partResultCodes: List<Int>, resultOkCode: Int): String {
        if (partResultCodes.isEmpty()) return "unknown"
        return if (partResultCodes.all { it == resultOkCode }) "sent" else "failed"
    }
}
