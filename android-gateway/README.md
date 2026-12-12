# STOQWISE SMS Gateway (`com.stoqwise.smsgateway`)

Native Kotlin Android application for pairing company Android phones with **STOQWISE** and dispatching SMS messages over local SIM cards.

## Features

- **QR Code & Manual Pairing**: Scans the pairing QR JSON from `/gateway/dashboard` (or accepts manual gateway URL + pairing token) and pairs over HTTPS via `/api/gateway/device/pair`.
- **Foreground Polling + WorkManager Backup**: Keeps polling active even when minimized (`GatewayForegroundService`), auto-recovers on network reconnect, and restarts on device boot (`BootReceiver`).
- **Dual-SIM Selection**: Lets operators choose SIM 1 or SIM 2 when multiple active SIM subscriptions are present.
- **Honest Carrier Reporting**:
  - `sent` is reported only when `SmsManager` returns `Activity.RESULT_OK` for all message parts.
  - `delivered` is reported **only** when the carrier confirms delivery via `SMS_DELIVERED`.
  - `failed` is reported with carrier/Android error details (`NO_SERVICE`, `RADIO_OFF`, `ANDROID_RATE_LIMIT`, etc.).
- **Local Duplicate Guard & Activity Log**: Persists recently dispatched message IDs and local message history across restarts.

## Local Release Build & Signing

No external CI or third-party APK builder is required. Configure release signing locally using a private keystore **outside** the repository (e.g., `/root/.stoqwise-signing/stoqwise-gateway-release.jks` or `keystore.properties` kept out of source archives):

```bash
gradle -p android-gateway assembleRelease \
  -PversionCode=1 \
  -PversionName=1.0.0 \
  --no-daemon
```

Never commit or bundle `*.jks`, `*.keystore`, or `keystore.properties` inside source ZIP downloads.
