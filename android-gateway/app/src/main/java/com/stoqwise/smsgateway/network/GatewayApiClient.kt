package com.stoqwise.smsgateway.network

import com.stoqwise.smsgateway.model.DeviceInfo
import com.stoqwise.smsgateway.model.HeartbeatRequest
import com.stoqwise.smsgateway.model.PairRequest
import com.stoqwise.smsgateway.model.PairResult
import com.stoqwise.smsgateway.model.PollResult
import com.stoqwise.smsgateway.model.ReportOutcomeRequest
import com.stoqwise.smsgateway.model.SimSlotInfo
import com.stoqwise.smsgateway.model.SmsJob
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

class GatewayApiClient {

    fun pairDevice(baseUrl: String, req: PairRequest): PairResult {
        val body = JSONObject().apply {
            put("pairingCode", req.pairingCode)
            put("deviceName", req.deviceName)
            put("hardwareFingerprint", req.hardwareFingerprint)
            put("deviceModel", req.deviceModel)
            put("manufacturer", req.manufacturer)
            put("androidVersion", req.androidVersion)
            put("appVersion", req.appVersion)
            put("simSlots", simSlotsToJson(req.simSlots))
            put("selectedSimSlot", req.selectedSimSlot)
            put("smsPermissionGranted", req.smsPermissionGranted)
            put("phonePermissionGranted", req.phonePermissionGranted)
            put("batteryOptimizationIgnored", req.batteryOptimizationIgnored)
            put("batteryLevel", req.batteryLevel)
            put("networkType", req.networkType)
        }

        val resp = request("POST", "$baseUrl/api/gateway/device/pair", null, body)
        if (!resp.ok) {
            return PairResult(success = false, error = resp.errorMessage)
        }
        val json = resp.json ?: return PairResult(success = false, error = "Invalid JSON response")
        return PairResult(
            success = json.optBoolean("success", false),
            deviceToken = json.optString("deviceToken").takeIf { it.isNotBlank() },
            device = json.optJSONObject("device")?.let { parseDeviceInfo(it) },
            error = json.optString("error").takeIf { it.isNotBlank() }
        )
    }

    fun sendHeartbeat(baseUrl: String, token: String, req: HeartbeatRequest): Pair<Boolean, String?> {
        val body = JSONObject().apply {
            put("selectedSimSlot", req.selectedSimSlot)
            put("simSlots", simSlotsToJson(req.simSlots))
            put("smsPermissionGranted", req.smsPermissionGranted)
            put("phonePermissionGranted", req.phonePermissionGranted)
            put("batteryOptimizationIgnored", req.batteryOptimizationIgnored)
            put("batteryLevel", req.batteryLevel)
            put("networkType", req.networkType)
            put("appVersion", req.appVersion)
        }
        val resp = request("POST", "$baseUrl/api/gateway/device/heartbeat", token, body)
        return resp.ok to (if (resp.ok) null else resp.errorMessage)
    }

    fun pollNextJob(baseUrl: String, token: String): PollResult {
        val resp = request("GET", "$baseUrl/api/gateway/device/poll", token, null)
        if (!resp.ok) {
            return PollResult(
                success = false,
                error = resp.errorMessage,
                statusCode = resp.statusCode
            )
        }
        val json = resp.json ?: return PollResult(success = false, error = "Invalid poll payload", statusCode = resp.statusCode)
        val jobObj = json.optJSONObject("job")
        val job = if (jobObj != null) {
            SmsJob(
                id = jobObj.optString("id"),
                recipient = jobObj.optString("recipient"),
                message = jobObj.optString("message"),
                segments = jobObj.optInt("segments", 1),
                sourceApp = jobObj.optString("sourceApp", "api"),
                externalReference = jobObj.optString("externalReference").takeIf { it.isNotBlank() }
            )
        } else null

        return PollResult(
            success = true,
            job = job,
            reason = json.optString("reason").takeIf { it.isNotBlank() },
            statusCode = resp.statusCode
        )
    }

    fun reportJobResult(baseUrl: String, token: String, req: ReportOutcomeRequest): Pair<Boolean, String?> {
        val body = JSONObject().apply {
            put("messageId", req.messageId)
            put("outcome", req.outcome)
            req.errorCode?.let { put("errorCode", it) }
            req.errorMessage?.let { put("errorMessage", it) }
            req.carrierHandoffRaw?.let { put("carrierHandoffRaw", it) }
            req.simSlotUsed?.let { put("simSlotUsed", it) }
            req.simCarrier?.let { put("simCarrier", it) }
            put("permanentFailure", req.permanentFailure)
        }
        val resp = request("POST", "$baseUrl/api/gateway/device/report", token, body)
        return resp.ok to (if (resp.ok) null else resp.errorMessage)
    }

    fun disconnectDevice(baseUrl: String, token: String): Pair<Boolean, String?> {
        val resp = request("POST", "$baseUrl/api/gateway/device/disconnect", token, JSONObject())
        return resp.ok to (if (resp.ok) null else resp.errorMessage)
    }

    private fun simSlotsToJson(slots: List<SimSlotInfo>): JSONArray {
        val arr = JSONArray()
        slots.forEach { slot ->
            arr.put(
                JSONObject().apply {
                    put("slotIndex", slot.slotIndex)
                    put("subscriptionId", slot.subscriptionId)
                    put("carrierName", slot.carrierName)
                    put("displayName", slot.displayName)
                    slot.phoneNumberMasked?.let { put("phoneNumberMasked", it) }
                }
            )
        }
        return arr
    }

    private fun parseDeviceInfo(obj: JSONObject): DeviceInfo {
        val slotsArr = obj.optJSONArray("simSlots") ?: JSONArray()
        val slots = (0 until slotsArr.length()).mapNotNull { idx ->
            val s = slotsArr.optJSONObject(idx) ?: return@mapNotNull null
            SimSlotInfo(
                slotIndex = s.optInt("slotIndex", 0),
                subscriptionId = s.optInt("subscriptionId", -1),
                carrierName = s.optString("carrierName", "Unknown SIM"),
                displayName = s.optString("displayName", "SIM ${idx + 1}"),
                phoneNumberMasked = s.optString("phoneNumberMasked").takeIf { it.isNotBlank() }
            )
        }
        return DeviceInfo(
            id = obj.optString("id"),
            accountId = obj.optString("accountId"),
            deviceName = obj.optString("deviceName"),
            status = obj.optString("status", "online"),
            selectedSimSlot = obj.optInt("selectedSimSlot", 0),
            simSlots = slots
        )
    }

    private data class HttpResponse(
        val ok: Boolean,
        val statusCode: Int,
        val json: JSONObject?,
        val errorMessage: String
    )

    private fun request(method: String, fullUrl: String, bearerToken: String?, body: JSONObject?): HttpResponse {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(fullUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 15_000
                readTimeout = 20_000
                setRequestProperty("Accept", "application/json")
                if (!bearerToken.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $bearerToken")
                }
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    OutputStreamWriter(outputStream, Charsets.UTF_8).use { writer ->
                        writer.write(body.toString())
                        writer.flush()
                    }
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val rawText = if (stream != null) {
                BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
            } else ""
            val parsed = try {
                if (rawText.isNotBlank()) JSONObject(rawText) else JSONObject()
            } catch (_: Exception) {
                null
            }
            val errMsg = parsed?.optString("error")?.takeIf { it.isNotBlank() }
                ?: if (code !in 200..299) "HTTP $code from gateway server" else ""
            HttpResponse(ok = code in 200..299, statusCode = code, json = parsed, errorMessage = errMsg)
        } catch (ex: Exception) {
            HttpResponse(
                ok = false,
                statusCode = 0,
                json = null,
                errorMessage = ex.message ?: "Network error reaching STOQWISE Gateway"
            )
        } finally {
            conn?.disconnect()
        }
    }
}
