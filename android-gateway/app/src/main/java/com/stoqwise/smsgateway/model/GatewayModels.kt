package com.stoqwise.smsgateway.model

data class SimSlotInfo(
    val slotIndex: Int,
    val subscriptionId: Int,
    val carrierName: String,
    val displayName: String,
    val phoneNumberMasked: String? = null
)

data class PairRequest(
    val pairingCode: String,
    val deviceName: String,
    val hardwareFingerprint: String,
    val deviceModel: String,
    val manufacturer: String,
    val androidVersion: String,
    val appVersion: String,
    val simSlots: List<SimSlotInfo>,
    val selectedSimSlot: Int,
    val smsPermissionGranted: Boolean,
    val phonePermissionGranted: Boolean,
    val batteryOptimizationIgnored: Boolean,
    val batteryLevel: Int,
    val networkType: String
)

data class DeviceInfo(
    val id: String,
    val accountId: String,
    val deviceName: String,
    val status: String,
    val selectedSimSlot: Int,
    val simSlots: List<SimSlotInfo>
)

data class PairResult(
    val success: Boolean,
    val deviceToken: String? = null,
    val device: DeviceInfo? = null,
    val error: String? = null
)

data class HeartbeatRequest(
    val selectedSimSlot: Int,
    val simSlots: List<SimSlotInfo>,
    val smsPermissionGranted: Boolean,
    val phonePermissionGranted: Boolean,
    val batteryOptimizationIgnored: Boolean,
    val batteryLevel: Int,
    val networkType: String,
    val appVersion: String
)

data class SmsJob(
    val id: String,
    val recipient: String,
    val message: String,
    val segments: Int,
    val sourceApp: String,
    val externalReference: String? = null
)

data class PollResult(
    val success: Boolean,
    val job: SmsJob? = null,
    val reason: String? = null,
    val error: String? = null,
    val statusCode: Int = 200
)

data class ReportOutcomeRequest(
    val messageId: String,
    val outcome: String, // "sent" | "delivered" | "failed" | "unknown"
    val errorCode: String? = null,
    val errorMessage: String? = null,
    val carrierHandoffRaw: String? = null,
    val simSlotUsed: String? = null,
    val simCarrier: String? = null,
    val permanentFailure: Boolean = false
)

data class ActivityLogEntry(
    val id: String,
    val timestampMs: Long,
    val recipient: String,
    val status: String,
    val detail: String
)

data class ParsedQrPairing(
    val serverUrl: String,
    val pairingCode: String
)

data class GatewayRuntimeState(
    val isPaired: Boolean = false,
    val serverBaseUrl: String = "",
    val deviceId: String = "",
    val deviceName: String = "",
    val serviceRunning: Boolean = false,
    val selectedSimSlot: Int = 0,
    val simSlots: List<SimSlotInfo> = emptyList(),
    val lastHeartbeatMs: Long = 0L,
    val lastPollMs: Long = 0L,
    val lastError: String? = null,
    val sentTodayCount: Int = 0,
    val deliveredTodayCount: Int = 0,
    val failedTodayCount: Int = 0,
    val recentActivity: List<ActivityLogEntry> = emptyList()
)
