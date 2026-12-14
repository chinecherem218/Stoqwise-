#!/usr/bin/env bash
set -euo pipefail

APK_PATH="${1:-}"
REPORT_OUT="${2:-forensic-report.md}"
RAW_LOG_OUT="${3:-forensic-raw.log}"

if [ -z "$APK_PATH" ] || [ ! -f "$APK_PATH" ]; then
  echo "::error::Target APK file not found: '${APK_PATH:-<empty>}'"
  exit 1
fi

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
BUILD_TOOLS_DIR=""
if [ -d "$SDK_ROOT/build-tools" ]; then
  BUILD_TOOLS_DIR="$(find "$SDK_ROOT/build-tools" -maxdepth 1 -mindepth 1 -type d | sort -V | tail -n1 || true)"
fi

AAPT2="$(command -v aapt2 || ([ -n "$BUILD_TOOLS_DIR" ] && echo "$BUILD_TOOLS_DIR/aapt2") || true)"
APKSIGNER="$(command -v apksigner || ([ -n "$BUILD_TOOLS_DIR" ] && echo "$BUILD_TOOLS_DIR/apksigner") || true)"
ZIPALIGN="$(command -v zipalign || ([ -n "$BUILD_TOOLS_DIR" ] && echo "$BUILD_TOOLS_DIR/zipalign") || true)"
APKANALYZER="${APKANALYZER_BIN:-$(command -v apkanalyzer || true)}"
ADB_BIN="$(command -v adb || ([ -x "$SDK_ROOT/platform-tools/adb" ] && echo "$SDK_ROOT/platform-tools/adb") || true)"

exec > >(tee "$RAW_LOG_OUT") 2>&1

FILE_BYTES="$(stat -c%s "$APK_PATH")"
FILE_SHA256="$(sha256sum "$APK_PATH" | awk '{print $1}')"

echo "====================================================================="
echo "STOQWISE SMS GATEWAY — PRE-REBUILD FORENSIC APK DIAGNOSIS"
echo "====================================================================="
echo "APK Path      : $APK_PATH"
echo "File Size     : $FILE_BYTES bytes ($(awk -v b="$FILE_BYTES" 'BEGIN{printf "%.2f MB", b/1048576}'))"
echo "SHA-256       : $FILE_SHA256"
echo "SDK Tools     : aapt2=${AAPT2:-missing} | apksigner=${APKSIGNER:-missing} | zipalign=${ZIPALIGN:-missing} | apkanalyzer=${APKANALYZER:-missing} | adb=${ADB_BIN:-missing}"
echo ""

echo "=== 1. ARCHIVE INTEGRITY (unzip -tqq) ==="
UNZIP_TEST_RC=0
set +e
unzip -tqq "$APK_PATH"
UNZIP_TEST_RC=$?
set -e
echo "unzip -tqq exit=$UNZIP_TEST_RC"

echo ""
echo "=== 2. ARCHIVE BINARY STRUCTURE & ELF/ARSC/DEX/MANIFEST AUDIT ==="
STRUCT_SUMMARY="$(python3 - "$APK_PATH" <<'PY'
import struct, sys, zipfile

apk_path = sys.argv[1]
elf_machines = {
    3: "x86",
    40: "armeabi-v7a (ARM32)",
    62: "x86_64",
    183: "arm64-v8a (AArch64)",
}

try:
    with zipfile.ZipFile(apk_path, "r") as zf:
        infos = zf.infolist()
        by_name = {i.filename: i for i in infos}
        print(f"Total ZIP entries: {len(infos)}")

        # Manifest check
        mf = by_name.get("AndroidManifest.xml")
        if not mf:
            print("CRITICAL: AndroidManifest.xml MISSING from APK root")
        else:
            hdr = zf.read("AndroidManifest.xml")[:4]
            print(f"AndroidManifest.xml: size={mf.file_size} compress={mf.compress_type} header={hdr!r} (AXML={'YES' if hdr == b'\\x03\\x00\\x08\\x00' else 'NO'})")

        # DEX check
        dexes = sorted(n for n in by_name if n.startswith("classes") and n.endswith(".dex"))
        print(f"DEX files ({len(dexes)}): {', '.join(dexes) if dexes else 'NONE'}")
        for d in dexes:
            dh = zf.read(d)[:4]
            print(f"  {d}: size={by_name[d].file_size} header={dh!r}")

        # resources.arsc check
        arsc = by_name.get("resources.arsc")
        if not arsc:
            print("CRITICAL: resources.arsc MISSING from APK root")
        else:
            ah = zf.read("resources.arsc")[:4]
            comp = "Stored(0)" if arsc.compress_type == zipfile.ZIP_STORED else f"Deflated/Other({arsc.compress_type}) [BREAKS ANDROID 11+!]"
            print(f"resources.arsc: size={arsc.file_size} method={comp} header={ah!r} offset={arsc.header_offset}")

        # Check for AAB / split indicators
        bundle_hits = [n for n in by_name if n.endswith(".pb") or n.endswith(".apk") or n.startswith("base/")]
        print(f"Bundle/nested-APK markers: {bundle_hits if bundle_hits else 'None (looks monolithic ZIP)'}")

        # Native .so libraries & ELF header check
        sos = sorted(n for n in by_name if n.startswith("lib/") and n.endswith(".so"))
        abis = sorted({n.split("/")[1] for n in sos if len(n.split("/")) >= 3})
        print(f"Native ABI folders: {abis if abis else 'NONE'} | Total .so count: {len(sos)}")
        for so in sos:
            info = by_name[so]
            data = zf.read(so)
            arch = "invalid-elf"
            if len(data) >= 20 and data[:4] == b"\x7fELF":
                e_machine = struct.unpack("<H", data[18:20])[0]
                arch = elf_machines.get(e_machine, f"e_machine={e_machine}")
            comp = "Stored(0)" if info.compress_type == zipfile.ZIP_STORED else f"Deflated({info.compress_type})"
            print(f"  {so}: size={info.file_size} compress={comp} elf={arch}")
except zipfile.BadZipFile as exc:
    print(f"CRITICAL: Not a valid ZIP/APK file: {exc}")
PY
)"
printf '%s\n' "$STRUCT_SUMMARY"

BADGING=""
XMLTREE=""
MANIFEST_XML=""
APKSIG_OUT=""
ZIPALIGN_OUT=""

if [ -n "$AAPT2" ] && [ -x "$AAPT2" ]; then
  echo ""
  echo "=== 3. AAPT2 BADGING & BINARY MANIFEST XMLTREE ==="
  set +e
  BADGING="$("$AAPT2" dump badging "$APK_PATH" 2>&1)"
  echo "--- aapt2 dump badging (rc=$?) ---"
  printf '%s\n' "$BADGING"
  XMLTREE="$("$AAPT2" dump xmltree "$APK_PATH" --file AndroidManifest.xml 2>&1)"
  echo "--- aapt2 dump xmltree AndroidManifest.xml (rc=$?) ---"
  printf '%s\n' "$XMLTREE"
  set -e
fi

if [ -n "$APKANALYZER" ] && [ -x "$APKANALYZER" ]; then
  echo ""
  echo "=== 4. APKANALYZER SUMMARY & DECODED MANIFEST ==="
  set +e
  echo "summary: $("$APKANALYZER" apk summary "$APK_PATH" 2>&1)"
  echo "application-id: $("$APKANALYZER" manifest application-id "$APK_PATH" 2>&1)"
  echo "min-sdk: $("$APKANALYZER" manifest min-sdk "$APK_PATH" 2>&1)"
  echo "target-sdk: $("$APKANALYZER" manifest target-sdk "$APK_PATH" 2>&1)"
  MANIFEST_XML="$("$APKANALYZER" manifest print "$APK_PATH" 2>&1)"
  printf '%s\n' "$MANIFEST_XML"
  set -e
fi

if [ -n "$APKSIGNER" ] && [ -x "$APKSIGNER" ]; then
  echo ""
  echo "=== 5. APKSIGNER SIGNATURE VERIFICATION ==="
  set +e
  APKSIG_OUT="$("$APKSIGNER" verify --verbose --print-certs "$APK_PATH" 2>&1)"
  echo "apksigner rc=$?"
  printf '%s\n' "$APKSIG_OUT"
  set -e
fi

if [ -n "$ZIPALIGN" ] && [ -x "$ZIPALIGN" ]; then
  echo ""
  echo "=== 6. ZIPALIGN CHECK (-c -v -p 4) ==="
  set +e
  ZIPALIGN_OUT="$("$ZIPALIGN" -c -v -p 4 "$APK_PATH" 2>&1)"
  ZIPALIGN_RC=$?
  echo "zipalign rc=$ZIPALIGN_RC"
  printf '%s\n' "$ZIPALIGN_OUT" | tail -n 30
  set -e
fi

ADB_INSTALL_RC="not-run"
ADB_INSTALL_OUT="No ADB device/emulator attached during static inspection."
PM_LOGCAT=""
LAUNCH_OUT=""
PKG_ID="$(printf '%s\n' "$BADGING" | sed -n "s/^package:[[:space:]]*name='\([^']*\)'.*/\1/p" | head -n1)"

if [ -n "$ADB_BIN" ] && [ -x "$ADB_BIN" ]; then
  DEVICE_COUNT="$("$ADB_BIN" devices | awk 'NR>1 && $2=="device" {c++} END{print c+0}')"
  if [ "$DEVICE_COUNT" -gt 0 ]; then
    echo ""
    echo "=== 7. LIVE ANDROID PACKAGEMANAGER REPRODUCTION (adb install, NO -t) ==="
    echo "Device props: api=$("$ADB_BIN" shell getprop ro.build.version.sdk | tr -d '\r') release=$("$ADB_BIN" shell getprop ro.build.version.release | tr -d '\r') abi=$("$ADB_BIN" shell getprop ro.product.cpu.abi | tr -d '\r') abilist=$("$ADB_BIN" shell getprop ro.product.cpu.abilist | tr -d '\r')"
    "$ADB_BIN" logcat -c || true
    set +e
    ADB_INSTALL_OUT="$("$ADB_BIN" install "$APK_PATH" 2>&1)"
    ADB_INSTALL_RC=$?
    set -e
    echo "adb install exit=$ADB_INSTALL_RC"
    printf '%s\n' "$ADB_INSTALL_OUT"

    sleep 2
    PM_LOGCAT="$("$ADB_BIN" logcat -d -v time | grep -iE 'PackageManager|PackageInstaller|Finsky|InstallAppProgress|AndroidRuntime|zip|native|v2|signature' | tail -n 120 || true)"
    echo "--- PackageManager / Installer Logcat ---"
    printf '%s\n' "$PM_LOGCAT"

    if [ "$ADB_INSTALL_RC" -eq 0 ] && [ -n "$PKG_ID" ]; then
      echo "--- Launch Test (pm path & am start) ---"
      "$ADB_BIN" shell pm path "$PKG_ID" || true
      LAUNCH_OUT="$("$ADB_BIN" shell monkey -p "$PKG_ID" -c android.intent.category.LAUNCHER 1 2>&1 || true)"
      printf '%s\n' "$LAUNCH_OUT"
      sleep 3
      echo "--- Post-Launch Logcat ---"
      "$ADB_BIN" logcat -d -v time | grep -iE "FATAL EXCEPTION|$PKG_ID|UnsatisfiedLinkError|AndroidRuntime" | tail -n 60 || true
    fi
  fi
fi

{
  echo "# STOQWISE SMS Gateway — Original APK Forensic Diagnosis"
  echo ""
  echo "- **Analyzed APK:** \`$(basename "$APK_PATH")\`"
  echo "- **Byte Size:** $FILE_BYTES bytes"
  echo "- **SHA-256:** \`$FILE_SHA256\`"
  echo "- **Package Identity:** \`${PKG_ID:-unknown}\`"
  echo "- **Archive Integrity (\`unzip -tqq\`):** exit \`$UNZIP_TEST_RC\`"
  echo "- **Live \`adb install\` (no \`-t\`):** exit \`$ADB_INSTALL_RC\`"
  echo ""
  echo "## Archive, Manifest, Resource & Native Layout"
  echo '```text'
  printf '%s\n' "$STRUCT_SUMMARY"
  echo '```'
  echo ""
  echo "## Signature Verification (\`apksigner\`)"
  echo '```text'
  printf '%s\n' "${APKSIG_OUT:-not available}"
  echo '```'
  echo ""
  echo "## Live PackageManager Reproduction Output"
  echo '```text'
  printf '%s\n' "$ADB_INSTALL_OUT"
  echo '```'
  echo ""
  echo "## PackageManager / Installer Logcat Excerpt"
  echo '```text'
  printf '%s\n' "${PM_LOGCAT:-none captured}"
  echo '```'
} > "$REPORT_OUT"

echo "Forensic report written to $REPORT_OUT"
