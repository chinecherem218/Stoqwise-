package com.stoqwise.smsgateway.data

import android.content.Context
import android.provider.Settings
import com.stoqwise.smsgateway.model.ActivityLogEntry
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class GatewayPreferences(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val appContext = context.applicationContext

    var serverBaseUrl: String
        get() = prefs.getString(KEY_SERVER_URL, "") ?: ""
        set(value) = prefs.edit().putString(KEY_SERVER_URL, value.trim().trimEnd('/')).apply()

    var deviceToken: String
        get() = prefs.getString(KEY_DEVICE_TOKEN, "") ?: ""
        set(value) = prefs.edit().putString(KEY_DEVICE_TOKEN, value).apply()

    var deviceId: String
        get() = prefs.getString(KEY_DEVICE_ID, "") ?: ""
        set(value) = prefs.edit().putString(KEY_DEVICE_ID, value).apply()

    var deviceName: String
        get() = prefs.getString(KEY_DEVICE_NAME, android.os.Build.MODEL ?: "Android Phone") ?: "Android Phone"
        set(value) = prefs.edit().putString(KEY_DEVICE_NAME, value).apply()

    var selectedSimSlot: Int
        get() = prefs.getInt(KEY_SELECTED_SIM_SLOT, 0)
        set(value) = prefs.edit().putInt(KEY_SELECTED_SIM_SLOT, value).apply()

    var pollingEnabled: Boolean
        get() = prefs.getBoolean(KEY_POLLING_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_POLLING_ENABLED, value).apply()

    val isPaired: Boolean
        get() = serverBaseUrl.isNotBlank() && deviceToken.isNotBlank() && deviceId.isNotBlank()

    fun getHardwareFingerprint(): String {
        val saved = prefs.getString(KEY_FINGERPRINT, null)
        if (!saved.isNullOrBlank()) return saved
        val androidId = Settings.Secure.getString(
            appContext.contentResolver,
            Settings.Secure.ANDROID_ID
        ) ?: java.util.UUID.randomUUID().toString()
        val fingerprint = "stoq-$androidId"
        prefs.edit().putString(KEY_FINGERPRINT, fingerprint).apply()
        return fingerprint
    }

    @Synchronized
    fun hasAlreadyDispatched(messageId: String): Boolean {
        val ordered = readDispatchedIds()
        if (ordered.contains(messageId)) return true
        val legacy = prefs.getStringSet(KEY_DISPATCHED_IDS, emptySet()) ?: emptySet()
        return legacy.contains(messageId)
    }

    @Synchronized
    fun markDispatched(messageId: String) {
        val existing = readDispatchedIds().toMutableList()
        if (!existing.contains(messageId)) {
            existing.add(messageId)
            val trimmed = if (existing.size > 500) existing.takeLast(500) else existing
            val arr = JSONArray()
            trimmed.forEach { arr.put(it) }
            prefs.edit().putString(KEY_DISPATCHED_IDS_JSON, arr.toString()).apply()
        }
    }

    private fun readDispatchedIds(): List<String> {
        val raw = prefs.getString(KEY_DISPATCHED_IDS_JSON, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { idx ->
                arr.optString(idx).takeIf { it.isNotBlank() }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun incrementCounter(kind: String) {
        ensureTodayCounterReset()
        val key = when (kind) {
            "sent" -> KEY_SENT_TODAY
            "delivered" -> KEY_DELIVERED_TODAY
            "failed" -> KEY_FAILED_TODAY
            else -> return
        }
        prefs.edit().putInt(key, prefs.getInt(key, 0) + 1).apply()
    }

    fun getTodayCounts(): Triple<Int, Int, Int> {
        ensureTodayCounterReset()
        return Triple(
            prefs.getInt(KEY_SENT_TODAY, 0),
            prefs.getInt(KEY_DELIVERED_TODAY, 0),
            prefs.getInt(KEY_FAILED_TODAY, 0)
        )
    }

    @Synchronized
    private fun ensureTodayCounterReset() {
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        val savedDate = prefs.getString(KEY_COUNTER_DATE, "")
        if (savedDate != today) {
            prefs.edit()
                .putString(KEY_COUNTER_DATE, today)
                .putInt(KEY_SENT_TODAY, 0)
                .putInt(KEY_DELIVERED_TODAY, 0)
                .putInt(KEY_FAILED_TODAY, 0)
                .apply()
        }
    }

    @Synchronized
    fun appendActivity(entry: ActivityLogEntry) {
        val list = getRecentActivity().toMutableList()
        list.removeAll { it.id == entry.id && it.status == entry.status }
        list.add(0, entry)
        val capped = list.take(100)
        val arr = JSONArray()
        capped.forEach { item ->
            arr.put(
                JSONObject().apply {
                    put("id", item.id)
                    put("timestampMs", item.timestampMs)
                    put("recipient", item.recipient)
                    put("status", item.status)
                    put("detail", item.detail)
                }
            )
        }
        prefs.edit().putString(KEY_ACTIVITY_JSON, arr.toString()).apply()
    }

    fun getRecentActivity(): List<ActivityLogEntry> {
        val raw = prefs.getString(KEY_ACTIVITY_JSON, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { idx ->
                val obj = arr.optJSONObject(idx) ?: return@mapNotNull null
                ActivityLogEntry(
                    id = obj.optString("id"),
                    timestampMs = obj.optLong("timestampMs"),
                    recipient = obj.optString("recipient"),
                    status = obj.optString("status"),
                    detail = obj.optString("detail")
                )
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun clearPairing() {
        prefs.edit()
            .remove(KEY_DEVICE_TOKEN)
            .remove(KEY_DEVICE_ID)
            .putBoolean(KEY_POLLING_ENABLED, false)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "stoqwise_gateway_prefs"
        private const val KEY_SERVER_URL = "server_base_url"
        private const val KEY_DEVICE_TOKEN = "device_token"
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_DEVICE_NAME = "device_name"
        private const val KEY_SELECTED_SIM_SLOT = "selected_sim_slot"
        private const val KEY_POLLING_ENABLED = "polling_enabled"
        private const val KEY_FINGERPRINT = "hardware_fingerprint"
        private const val KEY_DISPATCHED_IDS = "dispatched_message_ids"
        private const val KEY_DISPATCHED_IDS_JSON = "dispatched_message_ids_json"
        private const val KEY_ACTIVITY_JSON = "recent_activity_json"
        private const val KEY_COUNTER_DATE = "counter_date"
        private const val KEY_SENT_TODAY = "sent_today"
        private const val KEY_DELIVERED_TODAY = "delivered_today"
        private const val KEY_FAILED_TODAY = "failed_today"
    }
}
