#!/usr/bin/env bash
set -euo pipefail

APK_PATH="${1:-}"
TEST_LABEL="${2:-Android Emulator}"
REPORT_MD="${3:-emulator-result.md}"
RAW_LOG="${4:-emulator-raw.log}"

if [ -z "$APK_PATH" ] || [ ! -f "$APK_PATH" ]; then
  echo "::error::APK file missing for emulator verification: '${APK_PATH:-<empty>}'"
  exit 1
fi

exec > >(tee "$RAW_LOG") 2>&1

PKG="com.stoqwise.smsgateway"
MAIN_ACTIVITY="com.stoqwise.smsgateway/.MainActivity"

echo "=================================================================="
echo "STOQWISE SMS GATEWAY — LIVE EMULATOR INSTALL & GATEWAY VERIFICATION"
echo "Label : $TEST_LABEL"
echo "APK   : $APK_PATH ($(stat -c%s "$APK_PATH") bytes)"
echo "=================================================================="

ANDROID_REL="$(adb shell getprop ro.build.version.release | tr -d '\r')"
ANDROID_API="$(adb shell getprop ro.build.version.sdk | tr -d '\r')"
PRIMARY_ABI="$(adb shell getprop ro.product.cpu.abi | tr -d '\r')"
ABI_LIST="$(adb shell getprop ro.product.cpu.abilist | tr -d '\r')"
EMU_MODEL="$(adb shell getprop ro.product.model | tr -d '\r')"

echo "Emulator Target: Android $ANDROID_REL (API $ANDROID_API) | Primary ABI: $PRIMARY_ABI | ABI List: $ABI_LIST | Model: $EMU_MODEL"

# Ensure fresh install baseline (uninstall if present from snapshot)
adb uninstall "$PKG" >/dev/null 2>&1 || true
adb logcat -c || true

# 1. Normal user-semantics install (STRICTLY NO -t testOnly flag!)
echo "--- Step 1: Normal installation (adb install \"$APK_PATH\") ---"
INSTALL_RC=0
set +e
INSTALL_OUT="$(adb install "$APK_PATH" 2>&1)"
INSTALL_RC=$?
set -e
printf '%s\n' "$INSTALL_OUT"

sleep 2
PM_LOGS="$(adb logcat -d -v time | grep -iE "PackageManager|PackageInstaller|Install|${PKG}" | tail -n 80 || true)"

if [ "$INSTALL_RC" -ne 0 ] || ! printf '%s\n' "$INSTALL_OUT" | grep -q "Success"; then
  echo "=== PackageManager Failure Logs ==="
  printf '%s\n' "$PM_LOGS"
  {
    echo "| $TEST_LABEL | Android $ANDROID_REL | API $ANDROID_API | $PRIMARY_ABI | FAILED (exit $INSTALL_RC) | Not launched | \`$(printf '%s' "$INSTALL_OUT" | tr '\n' ' ' | sed 's/`//g')\` |"
  } > "$REPORT_MD"
  echo "::error::[$TEST_LABEL] Normal adb install failed (exit $INSTALL_RC): $INSTALL_OUT"
  exit 1
fi

PM_PATH="$(adb shell pm path "$PKG" | tr -d '\r')"
echo "Installed package path: $PM_PATH"
if [ -z "$PM_PATH" ]; then
  echo "::error::[$TEST_LABEL] pm path returned empty for $PKG after adb install reported Success."
  exit 1
fi

# 2. Optional secondary ABI slice test if emulator advertises multiple ABIs (e.g. x86 on x86_64 or arm64-v8a translation on API 35)
EXTRA_ABI_NOTE=""
for candidate_abi in arm64-v8a armeabi-v7a x86; do
  if [ "$candidate_abi" != "$PRIMARY_ABI" ] && printf '%s' ",$ABI_LIST," | grep -q ",$candidate_abi,"; then
    echo "--- Step 2: Explicit secondary ABI install verification (--abi $candidate_abi) ---"
    set +e
    ABI_OUT="$(adb install -r --abi "$candidate_abi" "$APK_PATH" 2>&1)"
    ABI_RC=$?
    set -e
    printf '%s\n' "$ABI_OUT"
    if [ "$ABI_RC" -eq 0 ] && printf '%s\n' "$ABI_OUT" | grep -q "Success"; then
      EXTRA_ABI_NOTE="${EXTRA_ABI_NOTE} + verified --abi $candidate_abi"
      # Restore primary ABI install for normal launch test
      adb install -r "$APK_PATH" >/dev/null 2>&1 || true
    else
      echo "::warning::Secondary --abi $candidate_abi test on API $ANDROID_API did not succeed: $ABI_OUT"
      EXTRA_ABI_NOTE="${EXTRA_ABI_NOTE} (--abi $candidate_abi unsupported/failed on image)"
    fi
  fi
done

# 3. Grant runtime permissions via pm grant and inspect manifest components
echo "--- Step 3: Granting runtime permissions & verifying manifest components ---"
adb shell pm grant "$PKG" android.permission.SEND_SMS 2>/dev/null || true
adb shell pm grant "$PKG" android.permission.READ_PHONE_STATE 2>/dev/null || true
adb shell pm grant "$PKG" android.permission.CAMERA 2>/dev/null || true
if [ "$ANDROID_API" -ge 33 ] 2>/dev/null; then
  adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS 2>/dev/null || true
fi

DUMPSYS_PKG="$(adb shell dumpsys package "$PKG" | tr -d '\r')"
for perm in android.permission.SEND_SMS android.permission.READ_PHONE_STATE android.permission.INTERNET; do
  if ! printf '%s\n' "$DUMPSYS_PKG" | grep -q "$perm"; then
    echo "::error::[$TEST_LABEL] Expected permission '$perm' missing in dumpsys package $PKG"
    exit 1
  fi
done

# 4. Launch MainActivity and verify survival + rendered UI + zero fatal crashes
echo "--- Step 4: Launching $MAIN_ACTIVITY & checking runtime stability ---"
adb logcat -c || true
LAUNCH_OUT="$(adb shell am start -W -n "$MAIN_ACTIVITY" 2>&1)"
printf '%s\n' "$LAUNCH_OUT"
if ! printf '%s\n' "$LAUNCH_OUT" | grep -qE "Status:\s*ok|Complete"; then
  echo "::error::[$TEST_LABEL] Activity launch did not report ok/Complete: $LAUNCH_OUT"
  exit 1
fi

sleep 5
PID="$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r' || true)"
if [ -z "$PID" ]; then
  PID="$(adb shell ps -A 2>/dev/null | awk -v p="$PKG" '$NF==p {print $2; exit}' || true)"
fi
echo "Running process PID: ${PID:-NONE}"
if [ -z "$PID" ]; then
  echo "=== Crash Logcat ==="
  adb logcat -d -v time | tail -n 120 || true
  echo "::error::[$TEST_LABEL] $PKG process exited immediately after launch!"
  exit 1
fi

WINDOW_CHECK="$(adb shell dumpsys window windows 2>/dev/null | grep -i "$PKG" || true)"
echo "Window focus check: ${WINDOW_CHECK:-<none>}"

# Check for fatal runtime errors / native library load errors
RUNTIME_LOGCAT="$(adb logcat -d -v time)"
FATAL_HITS="$(printf '%s\n' "$RUNTIME_LOGCAT" | grep -iE "FATAL EXCEPTION|UnsatisfiedLinkError|ForegroundServiceStartNotAllowedException|Process: $PKG" | head -n 40 || true)"
if printf '%s\n' "$FATAL_HITS" | grep -qiE "FATAL EXCEPTION|UnsatisfiedLinkError|ForegroundServiceStartNotAllowedException"; then
  echo "=== FATAL RUNTIME ERRORS DETECTED ==="
  printf '%s\n' "$FATAL_HITS"
  echo "::error::[$TEST_LABEL] Runtime crash or native library failure detected after launch."
  exit 1
fi

# 5. Reinstall / upgrade idempotency check (adb install -r without -t)
echo "--- Step 5: Normal upgrade/reinstall check (adb install -r) ---"
REINSTALL_OUT="$(adb install -r "$APK_PATH" 2>&1)"
printf '%s\n' "$REINSTALL_OUT"
if ! printf '%s\n' "$REINSTALL_OUT" | grep -q "Success"; then
  echo "::error::[$TEST_LABEL] Normal upgrade install (-r) failed: $REINSTALL_OUT"
  exit 1
fi

echo "Verified OK on $TEST_LABEL: Android $ANDROID_REL (API $ANDROID_API), ABI=$PRIMARY_ABI$EXTRA_ABI_NOTE, PID=$PID"
{
  echo "| $TEST_LABEL | Android $ANDROID_REL | API $ANDROID_API | ${PRIMARY_ABI}${EXTRA_ABI_NOTE} | Installed (normal \`adb install\` + \`-r\`) | Launched (PID $PID) | Zero fatal errors / UnsatisfiedLinkError |"
} > "$REPORT_MD"
