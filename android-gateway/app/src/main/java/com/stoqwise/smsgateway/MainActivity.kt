package com.stoqwise.smsgateway

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.stoqwise.smsgateway.data.GatewayPreferences
import com.stoqwise.smsgateway.service.GatewayForegroundService
import com.stoqwise.smsgateway.ui.StoqwiseGatewayRoot

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        val prefs = GatewayPreferences(applicationContext)
        GatewayForegroundService.syncStateSnapshot(applicationContext)
        if (prefs.isPaired && prefs.pollingEnabled) {
            GatewayForegroundService.start(applicationContext)
        }

        setContent {
            MaterialTheme {
                StoqwiseGatewayRoot()
            }
        }
    }
}
