package com.stoqwise.smsgateway.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.res.painterResource
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.stoqwise.smsgateway.BuildConfig
import com.stoqwise.smsgateway.R
import com.stoqwise.smsgateway.data.GatewayPreferences
import com.stoqwise.smsgateway.model.GatewayProtocol
import com.stoqwise.smsgateway.model.HeartbeatRequest
import com.stoqwise.smsgateway.model.PairRequest
import com.stoqwise.smsgateway.network.GatewayApiClient
import com.stoqwise.smsgateway.service.GatewayForegroundService
import com.stoqwise.smsgateway.sms.SimHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val Navy = Color(0xFF101C36)
private val Cobalt = Color(0xFF2457D6)
private val Orange = Color(0xFFFF922E)
private val SurfaceBg = Color(0xFFF5F8FF)
private val CardBorder = Color(0xFFDCE6FA)

@Composable
private fun StoqwiseGatewayLogoBadge(size: Dp = 44.dp) {
    Image(
        painter = painterResource(R.drawable.stoqwise_brand_logo),
        contentDescription = "STOQWISE Logo",
        contentScale = ContentScale.Crop,
        modifier = Modifier
            .size(size)
            .clip(RoundedCornerShape(12.dp))
    )
}

@Composable
fun StoqwiseGatewayRoot() {
    val context = LocalContext.current
    val prefs = remember { GatewayPreferences(context) }
    val runtime by GatewayForegroundService.runtimeState.collectAsState()

    val hasRequiredPerms = SimHelper.hasSendSmsPermission(context) &&
        SimHelper.hasReadPhoneStatePermission(context)

    var showPermissionsGuide by remember { mutableStateOf(!hasRequiredPerms) }

    if (showPermissionsGuide) {
        PermissionSetupScreen(
            onContinue = { showPermissionsGuide = false }
        )
    } else if (!runtime.isPaired && !prefs.isPaired) {
        PairDeviceScreen(
            onPairedSuccess = {
                GatewayForegroundService.syncStateSnapshot(context, serviceRunning = true)
                GatewayForegroundService.start(context)
            },
            onOpenPermissions = { showPermissionsGuide = true }
        )
    } else {
        GatewayDashboardScreen(
            onOpenPermissions = { showPermissionsGuide = true }
        )
    }
}

@Composable
fun PermissionSetupScreen(onContinue: () -> Unit) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var smsOk by remember { mutableStateOf(SimHelper.hasSendSmsPermission(context)) }
    var phoneOk by remember { mutableStateOf(SimHelper.hasReadPhoneStatePermission(context)) }
    var notifOk by remember { mutableStateOf(SimHelper.hasPostNotificationsPermission(context)) }
    var batteryOk by remember { mutableStateOf(SimHelper.isBatteryOptimizationIgnored(context)) }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                smsOk = SimHelper.hasSendSmsPermission(context)
                phoneOk = SimHelper.hasReadPhoneStatePermission(context)
                notifOk = SimHelper.hasPostNotificationsPermission(context)
                batteryOk = SimHelper.isBatteryOptimizationIgnored(context)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    val permsLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        smsOk = SimHelper.hasSendSmsPermission(context)
        phoneOk = SimHelper.hasReadPhoneStatePermission(context)
        notifOk = SimHelper.hasPostNotificationsPermission(context)
        batteryOk = SimHelper.isBatteryOptimizationIgnored(context)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceBg)
            .verticalScroll(rememberScrollState())
            .padding(20.dp)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(Navy)
                .padding(20.dp)
        ) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StoqwiseGatewayLogoBadge(size = 44.dp)
                    Spacer(modifier = Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "STOQWISE SMS Gateway",
                            color = Orange,
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.labelLarge
                        )
                        Text(
                            text = "Device Permission Setup",
                            color = Color.White,
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.headlineSmall
                        )
                    }
                }
                Spacer(modifier = Modifier.height(10.dp))
                Text(
                    text = "This app turns your phone's SIM card into an authorized SMS gateway. Grant SMS & SIM permissions to continue.",
                    color = Color(0xFFC5D6F5),
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        PermissionStatusRow("Send SMS via SIM", "Required to dispatch queued messages", smsOk)
        PermissionStatusRow("Read Phone / SIM State", "Required to detect Dual-SIM slots and carrier", phoneOk)
        PermissionStatusRow("Foreground Notifications", "Keeps polling active reliably", notifOk)
        PermissionStatusRow(
            "Battery Optimization Exempt",
            "Recommended so Android Doze does not pause queue polling",
            batteryOk
        )

        Spacer(modifier = Modifier.height(16.dp))

        Button(
            onClick = {
                val reqs = mutableListOf(
                    Manifest.permission.SEND_SMS,
                    Manifest.permission.READ_PHONE_STATE,
                    Manifest.permission.CAMERA
                )
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    reqs.add(Manifest.permission.POST_NOTIFICATIONS)
                }
                permsLauncher.launch(reqs.toTypedArray())
            },
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.buttonColors(containerColor = Cobalt)
        ) {
            Text("Grant SMS & Phone Permissions", color = Color.White, fontWeight = FontWeight.Bold)
        }

        Spacer(modifier = Modifier.height(10.dp))

        OutlinedButton(
            onClick = {
                val candidates = listOf(
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:${context.packageName}")
                    },
                    Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.parse("package:${context.packageName}")
                    }
                )
                for (candidate in candidates) {
                    val launched = runCatching {
                        context.startActivity(candidate)
                        true
                    }.getOrDefault(false)
                    if (launched) break
                }
                batteryOk = SimHelper.isBatteryOptimizationIgnored(context)
            },
            modifier = Modifier.fillMaxWidth()
        ) {
            Icon(painterResource(R.drawable.ic_gw_battery_charging), contentDescription = null, tint = Navy)
            Spacer(modifier = Modifier.width(8.dp))
            Text("Disable Battery Optimization", color = Navy, fontWeight = FontWeight.SemiBold)
        }

        Spacer(modifier = Modifier.height(20.dp))

        Button(
            onClick = onContinue,
            enabled = smsOk && phoneOk,
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.buttonColors(containerColor = Orange)
        ) {
            Text("Continue to Gateway", color = Navy, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun PermissionStatusRow(title: String, subtitle: String, granted: Boolean) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 5.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        shape = RoundedCornerShape(14.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
                .padding(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                painter = painterResource(if (granted) R.drawable.ic_gw_check_circle else R.drawable.ic_gw_warning),
                contentDescription = null,
                tint = if (granted) Color(0xFF16A34A) else Orange,
                modifier = Modifier.size(22.dp)
            )
            Spacer(modifier = Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(title, fontWeight = FontWeight.Bold, color = Navy, style = MaterialTheme.typography.bodyMedium)
                Text(subtitle, color = Color(0xFF64748B), style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable
fun PairDeviceScreen(
    onPairedSuccess: () -> Unit,
    onOpenPermissions: () -> Unit
) {
    val context = LocalContext.current
    val prefs = remember { GatewayPreferences(context) }
    val apiClient = remember { GatewayApiClient() }
    val scope = rememberCoroutineScope()

    var serverUrl by remember { mutableStateOf(prefs.serverBaseUrl) }
    var pairingCode by remember { mutableStateOf("") }
    var deviceName by remember { mutableStateOf(prefs.deviceName) }
    var isPairing by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var showScanner by remember { mutableStateOf(false) }

    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) showScanner = true
        else errorMsg = "Camera permission is required to scan QR codes, or enter the pairing code manually."
    }

    if (showScanner) {
        QrScannerSheet(
            onQrDetected = { raw ->
                showScanner = false
                val parsed = GatewayProtocol.parseQrPairingPayload(raw)
                if (parsed != null) {
                    serverUrl = parsed.serverUrl
                    pairingCode = parsed.pairingCode
                    errorMsg = null
                } else {
                    errorMsg = "QR code format not recognized. Use a QR generated on /gateway."
                }
            },
            onCancel = { showScanner = false }
        )
        return
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceBg)
            .verticalScroll(rememberScrollState())
            .padding(20.dp)
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(20.dp),
            color = Navy
        ) {
            Column(modifier = Modifier.padding(20.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StoqwiseGatewayLogoBadge(size = 44.dp)
                    Spacer(modifier = Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("STOQWISE SMS GATEWAY", color = Orange, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelMedium)
                        Text("Pair This Android Phone", color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.headlineSmall)
                    }
                }
                Spacer(modifier = Modifier.height(10.dp))
                Text(
                    "Scan the QR code from your STOQWISE Gateway dashboard or enter your server URL and 8-character pairing code.",
                    color = Color(0xFFC5D6F5),
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        Button(
            onClick = {
                if (SimHelper.hasCameraPermission(context)) showScanner = true
                else cameraLauncher.launch(Manifest.permission.CAMERA)
            },
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.buttonColors(containerColor = Cobalt)
        ) {
            Icon(painterResource(R.drawable.ic_gw_qr_scanner), contentDescription = null, tint = Color.White)
            Spacer(modifier = Modifier.width(8.dp))
            Text("Scan Pairing QR Code", color = Color.White, fontWeight = FontWeight.Bold)
        }

        Spacer(modifier = Modifier.height(16.dp))

        OutlinedTextField(
            value = serverUrl,
            onValueChange = { serverUrl = it },
            label = { Text("STOQWISE Gateway URL") },
            placeholder = { Text("https://your-stoqwise-domain") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(modifier = Modifier.height(10.dp))

        OutlinedTextField(
            value = pairingCode,
            onValueChange = { pairingCode = it.uppercase() },
            label = { Text("Pairing Code") },
            placeholder = { Text("8-character code") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(modifier = Modifier.height(10.dp))

        OutlinedTextField(
            value = deviceName,
            onValueChange = { deviceName = it },
            label = { Text("Device Label") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )

        errorMsg?.let { err ->
            Spacer(modifier = Modifier.height(12.dp))
            Text(err, color = Color(0xFFDC2626), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
        }

        Spacer(modifier = Modifier.height(16.dp))

        Button(
            enabled = !isPairing && serverUrl.isNotBlank() && pairingCode.isNotBlank(),
            onClick = {
                val normalized = GatewayProtocol.normalizeServerUrl(serverUrl)
                isPairing = true
                errorMsg = null
                scope.launch {
                    val sims = SimHelper.getActiveSimSlots(context)
                    val req = PairRequest(
                        pairingCode = pairingCode.trim().uppercase(),
                        deviceName = deviceName.trim().ifBlank { Build.MODEL },
                        hardwareFingerprint = prefs.getHardwareFingerprint(),
                        deviceModel = Build.MODEL,
                        manufacturer = Build.MANUFACTURER,
                        androidVersion = Build.VERSION.RELEASE,
                        appVersion = BuildConfig.VERSION_NAME,
                        simSlots = sims,
                        selectedSimSlot = sims.firstOrNull()?.slotIndex ?: 0,
                        smsPermissionGranted = SimHelper.hasSendSmsPermission(context),
                        phonePermissionGranted = SimHelper.hasReadPhoneStatePermission(context),
                        batteryOptimizationIgnored = SimHelper.isBatteryOptimizationIgnored(context),
                        batteryLevel = SimHelper.getBatteryLevel(context),
                        networkType = SimHelper.getNetworkType(context)
                    )
                    val result = withContext(Dispatchers.IO) { apiClient.pairDevice(normalized, req) }
                    isPairing = false
                    if (result.success && !result.deviceToken.isNullOrBlank() && result.device != null) {
                        prefs.serverBaseUrl = normalized
                        prefs.deviceToken = result.deviceToken
                        prefs.deviceId = result.device.id
                        prefs.deviceName = result.device.deviceName
                        prefs.selectedSimSlot = result.device.selectedSimSlot
                        prefs.pollingEnabled = true
                        onPairedSuccess()
                    } else {
                        errorMsg = result.error ?: "Failed to pair device."
                    }
                }
            },
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.buttonColors(containerColor = Orange)
        ) {
            if (isPairing) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), color = Navy, strokeWidth = 2.dp)
                Spacer(modifier = Modifier.width(8.dp))
            }
            Text("Connect Device", color = Navy, fontWeight = FontWeight.Bold)
        }

        Spacer(modifier = Modifier.height(10.dp))
        TextButton(onClick = onOpenPermissions, modifier = Modifier.align(Alignment.CenterHorizontally)) {
            Text("Review App Permissions", color = Cobalt)
        }
    }
}

@Composable
fun GatewayDashboardScreen(onOpenPermissions: () -> Unit) {
    val context = LocalContext.current
    val prefs = remember { GatewayPreferences(context) }
    val apiClient = remember { GatewayApiClient() }
    val runtime by GatewayForegroundService.runtimeState.collectAsState()
    val scope = rememberCoroutineScope()

    var confirmDisconnect by remember { mutableStateOf(false) }
    var heartbeatBusy by remember { mutableStateOf(false) }
    val sims = remember(runtime.simSlots) {
        runtime.simSlots.ifEmpty { SimHelper.getActiveSimSlots(context) }
    }
    val timeFmt = remember { SimpleDateFormat("HH:mm:ss", Locale.US) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(SurfaceBg)
            .padding(16.dp)
    ) {
        // Header Card
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(20.dp),
            color = Navy
        ) {
            Column(modifier = Modifier.padding(18.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        StoqwiseGatewayLogoBadge(size = 42.dp)
                        Spacer(modifier = Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text("STOQWISE SMS GATEWAY", color = Orange, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelSmall)
                            Text(runtime.deviceName.ifBlank { prefs.deviceName }, color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        }
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (runtime.serviceRunning) Color(0xFF16A34A) else Color(0xFF475569))
                            .padding(horizontal = 10.dp, vertical = 5.dp)
                    ) {
                        Text(
                            text = if (runtime.serviceRunning) "ONLINE" else "PAUSED",
                            color = Color.White,
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.labelSmall
                        )
                    }
                }

                Spacer(modifier = Modifier.height(10.dp))
                Text(
                    text = runtime.serverBaseUrl.ifBlank { prefs.serverBaseUrl },
                    color = Color(0xFFC5D6F5),
                    fontFamily = FontFamily.Monospace,
                    style = MaterialTheme.typography.bodySmall
                )
                Spacer(modifier = Modifier.height(12.dp))

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            if (runtime.serviceRunning) GatewayForegroundService.stop(context)
                            else GatewayForegroundService.start(context)
                        },
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (runtime.serviceRunning) Color(0xFF475569) else Orange
                        )
                    ) {
                        Icon(
                            painter = painterResource(if (runtime.serviceRunning) R.drawable.ic_gw_stop else R.drawable.ic_gw_play_arrow),
                            contentDescription = null,
                            tint = Color.White
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = if (runtime.serviceRunning) "Pause Polling" else "Start Gateway",
                            color = Color.White,
                            fontWeight = FontWeight.Bold
                        )
                    }

                    OutlinedButton(
                        enabled = !heartbeatBusy,
                        onClick = {
                            heartbeatBusy = true
                            scope.launch {
                                val currentSims = SimHelper.getActiveSimSlots(context)
                                withContext(Dispatchers.IO) {
                                    apiClient.sendHeartbeat(
                                        prefs.serverBaseUrl,
                                        prefs.deviceToken,
                                        HeartbeatRequest(
                                            selectedSimSlot = prefs.selectedSimSlot,
                                            simSlots = currentSims,
                                            smsPermissionGranted = SimHelper.hasSendSmsPermission(context),
                                            phonePermissionGranted = SimHelper.hasReadPhoneStatePermission(context),
                                            batteryOptimizationIgnored = SimHelper.isBatteryOptimizationIgnored(context),
                                            batteryLevel = SimHelper.getBatteryLevel(context),
                                            networkType = SimHelper.getNetworkType(context),
                                            appVersion = BuildConfig.VERSION_NAME
                                        )
                                    )
                                }
                                GatewayForegroundService.syncStateSnapshot(context)
                                heartbeatBusy = false
                            }
                        }
                    ) {
                        Icon(painterResource(R.drawable.ic_gw_refresh), contentDescription = "Heartbeat", tint = Color.White)
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Daily Counters
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StatTile("Sent", runtime.sentTodayCount, Cobalt, Modifier.weight(1f))
            StatTile("Delivered", runtime.deliveredTodayCount, Color(0xFF16A34A), Modifier.weight(1f))
            StatTile("Failed", runtime.failedTodayCount, Color(0xFFDC2626), Modifier.weight(1f))
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Dual-SIM Selector
        Card(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.cardColors(containerColor = Color.White),
            shape = RoundedCornerShape(16.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, CardBorder, RoundedCornerShape(16.dp))
                    .padding(14.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(painterResource(R.drawable.ic_gw_sim_card), contentDescription = null, tint = Cobalt, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Active Sending SIM", fontWeight = FontWeight.Bold, color = Navy, style = MaterialTheme.typography.titleSmall)
                }
                Spacer(modifier = Modifier.height(6.dp))
                if (sims.isEmpty()) {
                    Text(
                        "No active SIM detected or READ_PHONE_STATE permission missing.",
                        color = Color(0xFF64748B),
                        style = MaterialTheme.typography.bodySmall
                    )
                } else {
                    sims.forEach { sim ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    prefs.selectedSimSlot = sim.slotIndex
                                    GatewayForegroundService.syncStateSnapshot(context)
                                }
                                .padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            RadioButton(
                                selected = prefs.selectedSimSlot == sim.slotIndex,
                                onClick = {
                                    prefs.selectedSimSlot = sim.slotIndex
                                    GatewayForegroundService.syncStateSnapshot(context)
                                }
                            )
                            Text(
                                text = "SIM ${sim.slotIndex + 1} · ${sim.carrierName}${sim.phoneNumberMasked?.let { " ($it)" } ?: ""}",
                                color = Navy,
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }
            }
        }

        runtime.lastError?.let { err ->
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = "Notice: $err",
                color = Color(0xFFB45309),
                style = MaterialTheme.typography.bodySmall
            )
        }

        Spacer(modifier = Modifier.height(12.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(painterResource(R.drawable.ic_gw_sms), contentDescription = null, tint = Cobalt, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("Recent SMS Activity", fontWeight = FontWeight.Bold, color = Navy, style = MaterialTheme.typography.titleSmall)
            }
            Text("v${BuildConfig.VERSION_NAME}", color = Color(0xFF64748B), style = MaterialTheme.typography.labelSmall)
        }

        Spacer(modifier = Modifier.height(6.dp))

        LazyColumn(modifier = Modifier.weight(1f)) {
            if (runtime.recentActivity.isEmpty()) {
                item {
                    Text(
                        "No messages dispatched from this phone yet today.",
                        color = Color(0xFF64748B),
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(vertical = 12.dp)
                    )
                }
            } else {
                items(runtime.recentActivity) { entry ->
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 4.dp),
                        colors = CardDefaults.cardColors(containerColor = Color.White),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(1.dp, CardBorder, RoundedCornerShape(12.dp))
                                .padding(12.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(entry.recipient, fontWeight = FontWeight.Bold, color = Navy, fontFamily = FontFamily.Monospace)
                                Text(
                                    text = "${entry.status.uppercase()} · ${timeFmt.format(Date(entry.timestampMs))}",
                                    color = when (entry.status) {
                                        "delivered" -> Color(0xFF16A34A)
                                        "failed" -> Color(0xFFDC2626)
                                        else -> Cobalt
                                    },
                                    fontWeight = FontWeight.Bold,
                                    style = MaterialTheme.typography.labelSmall
                                )
                            }
                            Spacer(modifier = Modifier.height(2.dp))
                            Text(entry.detail, color = Color(0xFF475569), style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(8.dp))
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = onOpenPermissions) {
                Text("Permissions & Battery", color = Cobalt)
            }
            TextButton(onClick = { confirmDisconnect = true }) {
                Icon(painterResource(R.drawable.ic_gw_link_off), contentDescription = null, tint = Color(0xFFDC2626), modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Disconnect Phone", color = Color(0xFFDC2626))
            }
        }
    }

    if (confirmDisconnect) {
        AlertDialog(
            onDismissRequest = { confirmDisconnect = false },
            title = { Text("Disconnect Gateway Device?") },
            text = { Text("This revokes this phone's device token and stops SMS dispatching until re-paired.") },
            confirmButton = {
                Button(
                    onClick = {
                        confirmDisconnect = false
                        scope.launch {
                            withContext(Dispatchers.IO) {
                                apiClient.disconnectDevice(prefs.serverBaseUrl, prefs.deviceToken)
                            }
                            GatewayForegroundService.stop(context)
                            prefs.clearPairing()
                            GatewayForegroundService.syncStateSnapshot(context, serviceRunning = false)
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDC2626))
                ) {
                    Text("Disconnect", color = Color.White)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmDisconnect = false }) {
                    Text("Cancel")
                }
            }
        )
    }
}

@Composable
private fun StatTile(label: String, value: Int, accent: Color, modifier: Modifier = Modifier) {
    Card(
        modifier = modifier,
        colors = CardDefaults.cardColors(containerColor = Color.White),
        shape = RoundedCornerShape(14.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, CardBorder, RoundedCornerShape(14.dp))
                .padding(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(accent))
                Spacer(modifier = Modifier.width(6.dp))
                Text(label, color = Color(0xFF64748B), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
            }
            Spacer(modifier = Modifier.height(4.dp))
            Text(value.toString(), color = Navy, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        }
    }
}
