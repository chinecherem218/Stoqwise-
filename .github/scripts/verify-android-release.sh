#!/usr/bin/env bash
set -euo pipefail

BUILD_TOOLS_DIR="$ANDROID_HOME/build-tools/35.0.0"
APKSIGNER="$BUILD_TOOLS_DIR/apksigner"
AAPT2="$BUILD_TOOLS_DIR/aapt2"
ZIPALIGN="$BUILD_TOOLS_DIR/zipalign"
APKANALYZER="${APKANALYZER_BIN:-$(command -v apkanalyzer || true)}"
ASSETS_DIR="$RUNNER_TEMP/release-assets"
RELEASE_DATE_UTC="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
GIT_COMMIT_SHA="${GIT_COMMIT_SHA:-${GITHUB_SHA:-unknown}}"

for bin in "$APKSIGNER" "$AAPT2" "$ZIPALIGN"; do
  if [ ! -x "$bin" ]; then
    echo "::error::Required SDK verification binary missing or not executable: $bin"
    exit 1
  fi
done
if [ -z "$APKANALYZER" ] || [ ! -x "$APKANALYZER" ]; then
  echo "::error::Required apkanalyzer executable missing (APKANALYZER_BIN='${APKANALYZER_BIN:-}')"
  exit 1
fi

fail_check() {
  local app_name="$1"
  local apk_file="$2"
  local cmd_str="$3"
  local exit_code="$4"
  local cmd_output="$5"
  local expected_val="$6"
  local actual_val="$7"
  local root_cause="$8"

  echo "=================================================================="
  echo "VERIFICATION FAILURE — $app_name"
  echo "APK Filename  : $apk_file"
  echo "Command       : $cmd_str"
  echo "Exit Status   : $exit_code"
  echo "Expected      : $expected_val"
  echo "Actual        : $actual_val"
  echo "Probable Cause: $root_cause"
  echo "--- Command Output ---"
  printf '%s\n' "${cmd_output:-<empty>}"
  echo "=================================================================="
  echo "::error::[$app_name | $apk_file] Verification failed ($cmd_str, exit $exit_code) — Expected: $expected_val; Actual: $actual_val; Cause: $root_cause"
  exit 1
}

parse_xmltree_sdk_int() {
  local tree_text="$1"
  local attr_name="$2"
  local raw_val
  raw_val="$(printf '%s\n' "$tree_text" | awk -v attr="$attr_name" '
    $0 ~ attr {
      if (match($0, /\(type 0x10\)0x[0-9a-fA-F]+/)) {
        s = substr($0, RSTART, RLENGTH)
        sub(/\(type 0x10\)/, "", s)
        print s
        exit
      }
      if (match($0, /\(type 0x10\)[0-9]+/)) {
        s = substr($0, RSTART, RLENGTH)
        sub(/\(type 0x10\)/, "", s)
        print s
        exit
      }
      if (match($0, /=0[xX][0-9a-fA-F]+/)) {
        s = substr($0, RSTART + 1, RLENGTH - 1)
        print s
        exit
      }
      if (match($0, /=[0-9]+/)) {
        s = substr($0, RSTART + 1, RLENGTH - 1)
        print s
        exit
      }
    }
  ')"
  if [[ "$raw_val" =~ ^0[xX][0-9a-fA-F]+$ ]]; then
    echo $((raw_val))
  elif [[ "$raw_val" =~ ^[0-9]+$ ]]; then
    echo "$raw_val"
  fi
}

verify_apk() {
  local apk_path="$1"
  local expected_pkg="$2"
  local expected_activity="$3"
  local label="$4"
  local apk_name
  apk_name="$(basename "$apk_path")"

  echo "=== Verifying $label ($apk_path) ==="

  # A. Existence, readability, size & valid ZIP/APK structure
  if [ ! -f "$apk_path" ]; then
    fail_check "$label" "$apk_name" "test -f '$apk_path'" "1" "File missing" \
      "Existing APK file" "Missing" "Gradle assembleRelease did not produce expected APK or copy step failed."
  fi
  if [ ! -r "$apk_path" ]; then
    fail_check "$label" "$apk_name" "test -r '$apk_path'" "1" "Permission denied" \
      "Readable APK file" "Unreadable" "Filesystem permissions prevented reading the release APK."
  fi
  local file_size
  file_size="$(stat -c%s "$apk_path")"
  if [ "$file_size" -lt 100000 ]; then
    fail_check "$label" "$apk_name" "stat -c%s '$apk_path'" "1" "$file_size bytes" \
      "APK size >= 100000 bytes" "$file_size bytes" "Truncated, empty, or corrupted APK artifact generated."
  fi
  local unzip_out="" unzip_rc=0
  set +e
  unzip_out="$(unzip -tqq "$apk_path" 2>&1)"
  unzip_rc=$?
  set -e
  if [ "$unzip_rc" -ne 0 ]; then
    fail_check "$label" "$apk_name" "unzip -tqq '$apk_path'" "$unzip_rc" "$unzip_out" \
      "Valid ZIP/APK archive (exit 0)" "Invalid ZIP (exit $unzip_rc)" "APK archive is corrupted or incomplete."
  fi

  # G. 4-byte / page alignment verification
  local align_rc=0
  local align_out=""
  set +e
  align_out="$("$ZIPALIGN" -c -p 4 "$apk_path" 2>&1)"
  align_rc=$?
  set -e
  if [ "$align_rc" -ne 0 ]; then
    fail_check "$label" "$apk_name" "zipalign -c -p 4 '$apk_path'" "$align_rc" "$align_out" \
      "Verification successful (exit 0)" "Alignment failure (exit $align_rc)" \
      "APK uncompressed entries or native libraries are not 4-byte/page aligned."
  fi

  # F. Signature verification (capture stdout+stderr + exit status explicitly)
  local sig_rc=0
  local verify_verbose=""
  set +e
  verify_verbose="$("$APKSIGNER" verify --verbose --print-certs "$apk_path" 2>&1)"
  sig_rc=$?
  set -e
  verify_verbose="$(printf '%s' "$verify_verbose" | tr -d '\r')"
  printf '%s\n' "$verify_verbose"
  if [ "$sig_rc" -ne 0 ]; then
    fail_check "$label" "$apk_name" "apksigner verify --verbose --print-certs '$apk_path'" "$sig_rc" "$verify_verbose" \
      "Signature verifies (exit 0)" "apksigner exited $sig_rc" \
      "APK is unsigned, tampered after signing, or signed with an invalid certificate."
  fi
  if ! printf '%s\n' "$verify_verbose" | grep -Eq '^[[:space:]]*Verifies[[:space:]]*$' || printf '%s\n' "$verify_verbose" | grep -qi "DOES NOT VERIFY"; then
    fail_check "$label" "$apk_name" "apksigner verify --verbose --print-certs '$apk_path'" "$sig_rc" "$verify_verbose" \
      "Line 'Verifies' without 'DOES NOT VERIFY'" "Missing 'Verifies' confirmation" \
      "apksigner did not confirm intact cryptographic verification."
  fi

  local v1_verified v2_verified v3_verified signer_count cert_sha256
  v1_verified="$(printf '%s\n' "$verify_verbose" | awk -F': ' 'tolower($0) ~ /^verified using v1 scheme \(jar signing\):/ { gsub(/[[:space:]]/, "", $2); print tolower($2); exit }')"
  v2_verified="$(printf '%s\n' "$verify_verbose" | awk -F': ' 'tolower($0) ~ /^verified using v2 scheme \(apk signature scheme v2\):/ { gsub(/[[:space:]]/, "", $2); print tolower($2); exit }')"
  v3_verified="$(printf '%s\n' "$verify_verbose" | awk -F': ' 'tolower($0) ~ /^verified using v3 scheme \(apk signature scheme v3\):/ { gsub(/[[:space:]]/, "", $2); print tolower($2); exit }')"
  signer_count="$(printf '%s\n' "$verify_verbose" | awk -F': ' 'tolower($0) ~ /^number of signers:/ { gsub(/[[:space:]]/, "", $2); print $2; exit }')"
  cert_sha256="$(printf '%s\n' "$verify_verbose" | awk -F': ' 'tolower($0) ~ /signer #1 certificate sha-256 digest:/ { gsub(/[[:space:]]/, "", $2); print tolower($2); exit }')"

  echo "Parsed signature flags ($label) -> v1=${v1_verified:-unknown} v2=${v2_verified:-unknown} v3=${v3_verified:-unknown} signers=${signer_count:-unknown}"
  if [ "$v2_verified" != "true" ]; then
    fail_check "$label" "$apk_name" "apksigner verify (v2 scheme)" "1" "$verify_verbose" \
      "v2=true" "v2=${v2_verified:-empty}" \
      "APK Signature Scheme v2 is missing or disabled in signingConfig (required for Android 11+)."
  fi
  if [ "$v3_verified" != "true" ]; then
    fail_check "$label" "$apk_name" "apksigner verify (v3 scheme)" "1" "$verify_verbose" \
      "v3=true" "v3=${v3_verified:-empty}" \
      "APK Signature Scheme v3 is missing or disabled in signingConfig."
  fi
  if ! [[ "$signer_count" =~ ^[1-9][0-9]*$ ]]; then
    fail_check "$label" "$apk_name" "apksigner verify (signer count)" "1" "$verify_verbose" \
      "signer_count >= 1" "signer_count='${signer_count:-empty}'" \
      "No valid signing certificates found on the APK."
  fi
  if ! [[ "$cert_sha256" =~ ^[a-f0-9]{64}$ ]]; then
    fail_check "$label" "$apk_name" "apksigner verify --print-certs (SHA-256)" "1" "$verify_verbose" \
      "64-hex Signer #1 SHA-256 digest" "'${cert_sha256:-empty}'" \
      "Unable to extract Signer #1 SHA-256 certificate digest from apksigner output."
  fi

  # H1. Core archive contents, compiled AXML/DEX/ARSC headers & Android 11 uncompressed resources.arsc check
  local archive_report="" archive_rc=0 unzip_diag=""
  set +e
  unzip_diag="$(unzip -lv "$apk_path" 2>&1)"
  archive_report="$(python3 - "$apk_path" "$expected_pkg" <<'PY'
import struct, sys, zipfile

apk_path, expected_pkg = sys.argv[1], sys.argv[2]
expected_elf = {
    "arm64-v8a": 183,
    "armeabi-v7a": 40,
    "x86": 3,
    "x86_64": 62,
}
with zipfile.ZipFile(apk_path, "r") as zf:
    infos = {info.filename: info for info in zf.infolist()}

    nested_or_bundle = [name for name in infos if name.endswith(".apk") or name.endswith(".pb") or name.startswith("base/")]
    if nested_or_bundle:
        print(f"FAIL|Standalone monolithic APK|Bundle/split artifacts detected: {','.join(nested_or_bundle[:5])}|Generated file is not a standalone installable APK.")
        sys.exit(13)

    manifest = infos.get("AndroidManifest.xml")
    if not manifest or manifest.file_size <= 0:
        print(f"FAIL|Compiled AndroidManifest.xml present|Missing or empty (entries={len(infos)})|AndroidManifest.xml is missing or empty at the APK archive root.")
        sys.exit(2)
    manifest_hdr = zf.read("AndroidManifest.xml")[:4]
    if manifest_hdr != b"\x03\x00\x08\x00":
        print(f"FAIL|Compiled binary AXML AndroidManifest.xml|Unexpected header {manifest_hdr!r}|AndroidManifest.xml is not a valid compiled binary Android XML file.")
        sys.exit(3)

    dex_entries = [name for name in infos if name.startswith("classes") and name.endswith(".dex")]
    if not dex_entries:
        print("FAIL|classes*.dex present|No classes*.dex found|APK build is missing compiled DEX bytecode.")
        sys.exit(4)
    for dex_name in dex_entries:
        header = zf.read(dex_name)[:4]
        if infos[dex_name].file_size <= 32 or header != b"dex\n":
            print(f"FAIL|Valid DEX magic bytes|{dex_name} invalid header {header!r}|Compiled DEX bytecode in {dex_name} is missing or corrupted.")
            sys.exit(5)

    arsc = infos.get("resources.arsc")
    if not arsc or arsc.file_size <= 0:
        print("FAIL|resources.arsc present|Missing or empty|Compiled Android resource table resources.arsc is missing.")
        sys.exit(6)
    arsc_hdr = zf.read("resources.arsc")[:4]
    if arsc_hdr != b"\x02\x00\x0c\x00":
        print(f"FAIL|Valid compiled resources.arsc header|Unexpected header {arsc_hdr!r}|resources.arsc is not a valid compiled Android resource table.")
        sys.exit(7)
    if arsc.compress_type != zipfile.ZIP_STORED:
        print(f"FAIL|resources.arsc Method=Stored|compress_type={arsc.compress_type}|Android 11+ requires resources.arsc stored uncompressed and 4-byte aligned.")
        sys.exit(8)

    pngs = [name for name, info in infos.items() if name.startswith("res/") and name.endswith(".png") and info.file_size > 0]
    if not pngs:
        print("FAIL|Compiled PNG branding assets under res/|None|Launcher/branding PNG resources were stripped or omitted.")
        sys.exit(9)

    if expected_pkg == "com.stoqwise.smsgateway":
        for abi, expected_machine in expected_elf.items():
            for so_name in ("libbarhopper_v3.so", "libimage_processing_util_jni.so"):
                so_path = f"lib/{abi}/{so_name}"
                so_info = infos.get(so_path)
                if not so_info or so_info.file_size <= 0:
                    print(f"FAIL|Native library {so_path} present|Missing|4-ABI universal requirement violated: {so_path} omitted from Gateway APK.")
                    sys.exit(10)
                if so_info.compress_type == zipfile.ZIP_STORED:
                    print(f"FAIL|Deflated compression for {so_path}|Stored|Native library stored uncompressed despite extractNativeLibs=true.")
                    sys.exit(11)
                so_bytes = zf.read(so_path)
                if len(so_bytes) < 20 or so_bytes[:4] != b"\x7fELF":
                    print(f"FAIL|Valid ELF header for {so_path}|Invalid magic|Native library {so_path} is corrupted.")
                    sys.exit(14)
                e_machine = struct.unpack("<H", so_bytes[18:20])[0]
                if e_machine != expected_machine:
                    print(f"FAIL|ELF architecture for {so_path}|e_machine={e_machine}|Expected ELF machine {expected_machine} for {abi}.")
                    sys.exit(15)
        stored_sos = [name for name, info in infos.items() if name.startswith("lib/") and name.endswith(".so") and info.compress_type == zipfile.ZIP_STORED]
        if stored_sos:
            print(f"FAIL|All .so libs Deflated|Stored: {','.join(stored_sos)}|Uncompressed native libraries conflict with extractNativeLibs=true.")
            sys.exit(12)

    print(f"OK|entries={len(infos)}|manifest={manifest.file_size}B(AXML)|dex={','.join(sorted(dex_entries))}|arsc={arsc.file_size}B(Stored)|pngs={len(pngs)}")
PY
)"
  archive_rc=$?
  set -e
  if [ "$archive_rc" -ne 0 ]; then
    local fail_exp fail_act fail_cause
    IFS='|' read -r _ fail_exp fail_act fail_cause <<< "$archive_report"
    fail_check "$label" "$apk_name" "zipfile inspect '$apk_path'" "$archive_rc" \
      "${archive_report}\n--- unzip -lv ---\n${unzip_diag}" \
      "${fail_exp:-Valid AndroidManifest.xml, classes.dex, resources.arsc}" \
      "${fail_act:-Archive check failed (exit $archive_rc)}" \
      "${fail_cause:-APK archive structure verification failed.}"
  fi
  echo "Archive contents verified ($label): $archive_report"

  # B, C, D, E. Inspect manifest metadata independently via apkanalyzer AND aapt2
  local badging="" badging_rc=0 manifest_tree="" xml_rc=0 an_manifest="" an_manifest_rc=0 an_summary="" an_summary_rc=0
  set +e
  badging="$("$AAPT2" dump badging "$apk_path" 2>&1)"
  badging_rc=$?
  manifest_tree="$("$AAPT2" dump xmltree "$apk_path" --file AndroidManifest.xml 2>&1)"
  xml_rc=$?
  an_manifest="$("$APKANALYZER" manifest print "$apk_path" 2>&1)"
  an_manifest_rc=$?
  an_summary="$("$APKANALYZER" apk summary "$apk_path" 2>&1)"
  an_summary_rc=$?
  set -e
  badging="$(printf '%s' "$badging" | tr -d '\r')"
  manifest_tree="$(printf '%s' "$manifest_tree" | tr -d '\r')"

  if [ "$badging_rc" -ne 0 ] || [ -z "$badging" ]; then
    fail_check "$label" "$apk_name" "aapt2 dump badging '$apk_path'" "$badging_rc" "$badging" \
      "Non-empty badging output (exit 0)" "Failed (exit $badging_rc)" \
      "Binary AndroidManifest.xml or resource table cannot be parsed by aapt2."
  fi
  if [ "$xml_rc" -ne 0 ] || [ -z "$manifest_tree" ]; then
    fail_check "$label" "$apk_name" "aapt2 dump xmltree '$apk_path' --file AndroidManifest.xml" "$xml_rc" "$manifest_tree" \
      "Non-empty xmltree output (exit 0)" "Failed (exit $xml_rc)" \
      "Binary AndroidManifest.xml xmltree could not be parsed."
  fi
  if [ "$an_manifest_rc" -ne 0 ] || ! printf '%s\n' "$an_manifest" | grep -q "<manifest"; then
    fail_check "$label" "$apk_name" "apkanalyzer manifest print '$apk_path'" "$an_manifest_rc" "$an_manifest" \
      "Valid decoded <manifest> XML" "Failed (exit $an_manifest_rc)" \
      "apkanalyzer could not decode AndroidManifest.xml."
  fi
  if [ "$an_summary_rc" -eq 0 ] && [ -n "$an_summary" ]; then
    echo "apkanalyzer summary ($label): $(printf '%s' "$an_summary" | tr '\n' ' ')"
  fi

  local an_pkg="" an_ver_code="" an_ver_name="" an_min_sdk="" an_target_sdk=""
  local an_pkg_rc=0 an_vc_rc=0 an_vn_rc=0 an_min_rc=0 an_tgt_rc=0
  set +e
  an_pkg="$("$APKANALYZER" manifest application-id "$apk_path" 2>&1)"; an_pkg_rc=$?
  an_ver_code="$("$APKANALYZER" manifest version-code "$apk_path" 2>&1)"; an_vc_rc=$?
  an_ver_name="$("$APKANALYZER" manifest version-name "$apk_path" 2>&1)"; an_vn_rc=$?
  an_min_sdk="$("$APKANALYZER" manifest min-sdk "$apk_path" 2>&1)"; an_min_rc=$?
  an_target_sdk="$("$APKANALYZER" manifest target-sdk "$apk_path" 2>&1)"; an_tgt_rc=$?
  set -e
  an_pkg="$(printf '%s' "$an_pkg" | tr -d '\r\n' | xargs)"
  an_ver_code="$(printf '%s' "$an_ver_code" | tr -d '\r\n' | xargs)"
  an_ver_name="$(printf '%s' "$an_ver_name" | tr -d '\r\n' | xargs)"
  an_min_sdk="$(printf '%s' "$an_min_sdk" | tr -d '\r\n' | xargs)"
  an_target_sdk="$(printf '%s' "$an_target_sdk" | tr -d '\r\n' | xargs)"

  local pkg_line actual_pkg ver_code ver_name app_label launchable_line native_line
  pkg_line="$(printf '%s\n' "$badging" | awk '/^package:/ { print; exit }')"
  echo "Badging package line ($label): $pkg_line"

  actual_pkg="$(printf '%s\n' "$pkg_line" | sed -n "s/^package:[[:space:]]*name='\([^']*\)'.*/\1/p")"
  ver_code="$(printf '%s\n' "$pkg_line" | sed -n "s/.*[[:space:]]versionCode='\([^']*\)'.*/\1/p")"
  ver_name="$(printf '%s\n' "$pkg_line" | sed -n "s/.*[[:space:]]versionName='\([^']*\)'.*/\1/p")"
  app_label="$(printf '%s\n' "$badging" | sed -n "s/^application-label:'\([^']*\)'.*/\1/p" | head -n1)"
  if [ -z "$app_label" ]; then
    app_label="$(printf '%s\n' "$badging" | sed -n "s/^application:.*label='\([^']*\)'.*/\1/p" | head -n1)"
  fi
  launchable_line="$(printf '%s\n' "$badging" | awk '/^launchable-activity:/ { print; exit }')"
  native_line="$(printf '%s\n' "$badging" | awk '/^native-code:/ { print; exit }')"

  if [ "$an_pkg_rc" -eq 0 ] && [ -n "$an_pkg" ] && [ -n "$actual_pkg" ] && [ "$an_pkg" != "$actual_pkg" ]; then
    fail_check "$label" "$apk_name" "apkanalyzer vs aapt2 application-id" "1" "apkanalyzer='$an_pkg' aapt2='$actual_pkg'" \
      "Matching package IDs ($expected_pkg)" "apkanalyzer='$an_pkg', aapt2='$actual_pkg'" \
      "Conflicting package metadata extracted across Android SDK inspection tools."
  fi
  actual_pkg="${actual_pkg:-$an_pkg}"
  if [ "$actual_pkg" != "$expected_pkg" ]; then
    fail_check "$label" "$apk_name" "Package ID check ($pkg_line)" "1" "actual='$actual_pkg' apkanalyzer='$an_pkg' (rc=$an_pkg_rc)" \
      "$expected_pkg" "${actual_pkg:-empty}" \
      "APK applicationId mismatch or badging extraction error."
  fi

  if [ "$an_vc_rc" -eq 0 ] && [[ "$an_ver_code" =~ ^[0-9]+$ ]] && [ -n "$ver_code" ] && [ "$an_ver_code" != "$ver_code" ]; then
    fail_check "$label" "$apk_name" "apkanalyzer vs aapt2 version-code" "1" "apkanalyzer='$an_ver_code' aapt2='$ver_code'" \
      "Consistent versionCode" "apkanalyzer='$an_ver_code', aapt2='$ver_code'" \
      "Version code mismatch between apkanalyzer and aapt2."
  fi
  ver_code="${ver_code:-$an_ver_code}"
  ver_name="${ver_name:-$an_ver_name}"
  if ! [[ "$ver_code" =~ ^[1-9][0-9]*$ ]]; then
    fail_check "$label" "$apk_name" "versionCode check ($pkg_line)" "1" "ver_code='$ver_code' apkanalyzer='$an_ver_code'" \
      "Positive integer versionCode" "'${ver_code:-empty}'" \
      "Missing or non-numeric versionCode in build.gradle / manifest."
  fi
  if [ -z "$ver_name" ]; then
    fail_check "$label" "$apk_name" "versionName check ($pkg_line)" "1" "ver_name='$ver_name' apkanalyzer='$an_ver_name'" \
      "Non-empty versionName" "empty" \
      "Missing versionName in build.gradle / manifest."
  fi
  if [ -z "$launchable_line" ] || [[ "$launchable_line" != *"$expected_activity"* ]]; then
    fail_check "$label" "$apk_name" "aapt2 launchable-activity check" "1" "$launchable_line" \
      "launchable-activity containing '$expected_activity'" "'${launchable_line:-empty}'" \
      "Launcher MAIN/LAUNCHER activity missing or misconfigured in AndroidManifest.xml."
  fi

  # D. Minimum SDK extraction from apkanalyzer + aapt2 badging + aapt2 xmltree
  local badging_min_sdk xml_min_sdk
  badging_min_sdk="$(printf '%s\n' "$badging" | awk '
    /^(sdkVersion|minSdkVersion)[[:space:]]*:/ {
      if (match($0, /[0-9]+/)) { print substr($0, RSTART, RLENGTH); exit }
    }
    /^uses-sdk:.*minSdk(Version)?=/ {
      if (match($0, /minSdk(Version)?=['\''"]?[0-9]+/)) {
        s = substr($0, RSTART, RLENGTH)
        gsub(/[^0-9]/, "", s)
        print s
        exit
      }
    }
  ')"
  xml_min_sdk="$(parse_xmltree_sdk_int "$manifest_tree" "android:minSdkVersion|minSdkVersion")"

  echo "minSdk inspection ($label) -> apkanalyzer(rc=$an_min_rc): '${an_min_sdk:-empty}' | aapt2_badging: '${badging_min_sdk:-empty}' | aapt2_xmltree: '${xml_min_sdk:-empty}'"

  local min_sdk=""
  if [ "$an_min_rc" -eq 0 ] && [[ "$an_min_sdk" =~ ^[0-9]+$ ]]; then
    min_sdk="$an_min_sdk"
  elif [[ "$badging_min_sdk" =~ ^[0-9]+$ ]]; then
    min_sdk="$badging_min_sdk"
  elif [[ "$xml_min_sdk" =~ ^[0-9]+$ ]]; then
    min_sdk="$xml_min_sdk"
  fi

  if ! [[ "$min_sdk" =~ ^[0-9]+$ ]] || [ "$min_sdk" -lt 1 ]; then
    fail_check "$label" "$apk_name" "minSdkVersion extraction" "1" \
      "apkanalyzer(rc=$an_min_rc)='$an_min_sdk'; badging='$badging_min_sdk'; xmltree='$xml_min_sdk'" \
      "Numeric minSdkVersion <= 30" "'${min_sdk:-empty}'" \
      "Failed to extract minSdkVersion from apkanalyzer or aapt2."
  fi
  if [[ "$badging_min_sdk" =~ ^[0-9]+$ ]] && [ "$badging_min_sdk" != "$min_sdk" ]; then
    fail_check "$label" "$apk_name" "minSdkVersion cross-check (badging)" "1" \
      "min_sdk='$min_sdk' badging='$badging_min_sdk'" "Consistent minSdk" "Conflict ($min_sdk vs $badging_min_sdk)" \
      "minSdkVersion reported differently by apkanalyzer and aapt2 badging."
  fi
  if [[ "$xml_min_sdk" =~ ^[0-9]+$ ]] && [ "$xml_min_sdk" != "$min_sdk" ]; then
    fail_check "$label" "$apk_name" "minSdkVersion cross-check (xmltree)" "1" \
      "min_sdk='$min_sdk' xmltree='$xml_min_sdk'" "Consistent minSdk" "Conflict ($min_sdk vs $xml_min_sdk)" \
      "minSdkVersion reported differently by apkanalyzer and binary AndroidManifest xmltree."
  fi
  if [ "$min_sdk" -gt 24 ]; then
    fail_check "$label" "$apk_name" "minSdkVersion Android 7.0+ compatibility" "1" \
      "minSdk=$min_sdk" "minSdk <= 24 (Android 7.0)" "minSdk=$min_sdk" \
      "minSdk exceeds API 24, excluding Android 7.0+ devices."
  fi

  # E. Target SDK extraction from apkanalyzer + aapt2 badging + aapt2 xmltree
  local badging_target_sdk xml_target_sdk target_sdk=""
  badging_target_sdk="$(printf '%s\n' "$badging" | awk '
    /^targetSdkVersion[[:space:]]*:/ {
      if (match($0, /[0-9]+/)) { print substr($0, RSTART, RLENGTH); exit }
    }
    /^uses-sdk:.*targetSdk(Version)?=/ {
      if (match($0, /targetSdk(Version)?=['\''"]?[0-9]+/)) {
        s = substr($0, RSTART, RLENGTH)
        gsub(/[^0-9]/, "", s)
        print s
        exit
      }
    }
  ')"
  xml_target_sdk="$(parse_xmltree_sdk_int "$manifest_tree" "android:targetSdkVersion|targetSdkVersion")"

  echo "targetSdk inspection ($label) -> apkanalyzer(rc=$an_tgt_rc): '${an_target_sdk:-empty}' | aapt2_badging: '${badging_target_sdk:-empty}' | aapt2_xmltree: '${xml_target_sdk:-empty}'"

  if [ "$an_tgt_rc" -eq 0 ] && [[ "$an_target_sdk" =~ ^[0-9]+$ ]]; then
    target_sdk="$an_target_sdk"
  elif [[ "$badging_target_sdk" =~ ^[0-9]+$ ]]; then
    target_sdk="$badging_target_sdk"
  elif [[ "$xml_target_sdk" =~ ^[0-9]+$ ]]; then
    target_sdk="$xml_target_sdk"
  fi

  if ! [[ "$target_sdk" =~ ^[0-9]+$ ]] || [ "$target_sdk" -ne 35 ]; then
    fail_check "$label" "$apk_name" "targetSdkVersion check" "1" \
      "apkanalyzer='$an_target_sdk'; badging='$badging_target_sdk'; xmltree='$xml_target_sdk'" \
      "targetSdkVersion == 35" "'${target_sdk:-empty}'" \
      "Gradle targetSdk is not set to API 35."
  fi

  # H2. Reject android:testOnly="true" and split-APK attributes unconditionally
  if printf '%s\n' "$manifest_tree" | grep -qiE "testOnly.*(=true|\(type 0x12\)0xffffffff)" || printf '%s\n' "$an_manifest" | grep -qiE 'android:testOnly="true"'; then
    fail_check "$label" "$apk_name" "testOnly attribute check" "1" "android:testOnly=true detected" \
      "android:testOnly absent or false" "testOnly=true" \
      "testOnly=true causes standard Android PackageInstaller to reject user installs (INSTALL_FAILED_TEST_ONLY)."
  fi
  if printf '%s\n' "$an_manifest" | grep -qiE '<manifest[^>]*[[:space:]]split='; then
    fail_check "$label" "$apk_name" "Standalone non-split APK check" "1" "split attribute found in manifest" \
      "Monolithic standalone APK without split attribute" "Split APK" \
      "Split APKs cannot be installed standalone without companion configuration APKs."
  fi

  # H3. Gateway 4-ABI, extractNativeLibs, and optional hardware feature checks
  if [ "$expected_pkg" = "com.stoqwise.smsgateway" ]; then
    for req_abi in arm64-v8a armeabi-v7a x86 x86_64; do
      if [[ "$native_line" != *"$req_abi"* ]]; then
        fail_check "$label" "$apk_name" "aapt2 dump badging (native-code)" "1" "${native_line:-none}" \
          "native-code containing arm64-v8a, armeabi-v7a, x86, x86_64" "'${native_line:-none}'" \
          "abiFilters in android-gateway build.gradle missing required architecture '$req_abi'."
      fi
    done
    if ! printf '%s\n' "$manifest_tree" | grep -qiE "extractNativeLibs.*(=true|\(type 0x12\)0xffffffff)"; then
      fail_check "$label" "$apk_name" "aapt2 dump xmltree (extractNativeLibs)" "1" "$manifest_tree" \
        "android:extractNativeLibs=true" "Missing or false" \
        "Android native library extraction flag missing in AndroidManifest.xml."
    fi
    if printf '%s\n' "$badging" | grep -qiE "^uses-feature: name='android\.hardware\.(telephony|camera)'"; then
      fail_check "$label" "$apk_name" "aapt2 hardware feature filter check" "1" "$badging" \
        "uses-feature-not-required for telephony and camera" "Mandatory uses-feature found" \
        "Required hardware feature prevents installation on devices or emulators without declared feature flags."
    fi
    echo "Gateway universal check passed: 4 ABIs (arm64-v8a, armeabi-v7a, x86, x86_64), extractNativeLibs=true, testOnly=false, optional features"
  fi

  local file_sha256
  file_sha256="$(sha256sum "$apk_path" | awk '{print $1}')"
  if ! [[ "$file_sha256" =~ ^[a-f0-9]{64}$ ]]; then
    fail_check "$label" "$apk_name" "sha256sum '$apk_path'" "1" "$file_sha256" \
      "Valid 64-hex SHA-256 digest" "'$file_sha256'" \
      "Failed to compute APK SHA-256 digest."
  fi

  echo "Verified $label: pkg=$actual_pkg label='${app_label:-STOQWISE}' versionName=$ver_name versionCode=$ver_code minSdk=$min_sdk targetSdk=$target_sdk v2=$v2_verified v3=$v3_verified signers=$signer_count abis=${native_line:-none} size=$file_size sha256=$file_sha256 cert=$cert_sha256"

  if [ "$expected_pkg" = "com.stoqwise.app" ]; then
    MAIN_PKG="$actual_pkg"
    MAIN_VER_NAME="$ver_name"
    MAIN_VER_CODE="$ver_code"
    MAIN_APP_LABEL="${app_label:-STOQWISE}"
    MAIN_SHA256="$file_sha256"
    MAIN_CERT_SHA256="$cert_sha256"
    MAIN_SIZE="$file_size"
    MAIN_MIN_SDK="$min_sdk"
    MAIN_TARGET_SDK="$target_sdk"
    MAIN_V1="${v1_verified:-false}"
    MAIN_V2="$v2_verified"
    MAIN_V3="$v3_verified"
    MAIN_SIGNERS="$signer_count"
    echo "main_version_name=$ver_name" >> "$GITHUB_OUTPUT"
    echo "main_version_code=$ver_code" >> "$GITHUB_OUTPUT"
    echo "main_sha256=$file_sha256" >> "$GITHUB_OUTPUT"
    echo "main_cert_sha256=$cert_sha256" >> "$GITHUB_OUTPUT"
    echo "main_size=$file_size" >> "$GITHUB_OUTPUT"
    echo "main_min_sdk=$min_sdk" >> "$GITHUB_OUTPUT"
  else
    GW_PKG="$actual_pkg"
    GW_VER_NAME="$ver_name"
    GW_VER_CODE="$ver_code"
    GW_APP_LABEL="${app_label:-STOQWISE SMS Gateway}"
    GW_SHA256="$file_sha256"
    GW_CERT_SHA256="$cert_sha256"
    GW_SIZE="$file_size"
    GW_MIN_SDK="$min_sdk"
    GW_TARGET_SDK="$target_sdk"
    GW_V1="${v1_verified:-false}"
    GW_V2="$v2_verified"
    GW_V3="$v3_verified"
    GW_SIGNERS="$signer_count"
    GW_ABIS="$native_line"
    echo "gw_version_name=$ver_name" >> "$GITHUB_OUTPUT"
    echo "gw_version_code=$ver_code" >> "$GITHUB_OUTPUT"
    echo "gw_sha256=$file_sha256" >> "$GITHUB_OUTPUT"
    echo "gw_cert_sha256=$cert_sha256" >> "$GITHUB_OUTPUT"
    echo "gw_size=$file_size" >> "$GITHUB_OUTPUT"
    echo "gw_min_sdk=$min_sdk" >> "$GITHUB_OUTPUT"
  fi
}

verify_apk "$ASSETS_DIR/STOQWISE-main-release.apk" "com.stoqwise.app" "com.stoqwise.app.MainActivity" "STOQWISE Main App"
verify_apk "$ASSETS_DIR/STOQWISE-sms-gateway-release.apk" "com.stoqwise.smsgateway" "com.stoqwise.smsgateway.MainActivity" "STOQWISE SMS Gateway"

if [ "${GATEWAY_SEPARATE_KEY:-false}" = "false" ] && [ "$MAIN_CERT_SHA256" != "$GW_CERT_SHA256" ]; then
  fail_check "Release Signing Consistency" "STOQWISE-sms-gateway-release.apk" "Certificate SHA-256 comparison" "1" \
    "Main=$MAIN_CERT_SHA256 Gateway=$GW_CERT_SHA256" "$MAIN_CERT_SHA256" "$GW_CERT_SHA256" \
    "Main App and Gateway APKs were signed with different certificates despite shared keystore mode."
fi

if [ "$MAIN_SHA256" = "$GW_SHA256" ]; then
  fail_check "APK Artifact Distinctness" "STOQWISE-sms-gateway-release.apk" "Main vs Gateway SHA-256 comparison" "1" \
    "$MAIN_SHA256 == $GW_SHA256" "Distinct APK digests" "Identical SHA-256 digests" \
    "Gateway APK was overwritten by Main APK or vice versa."
fi

(
  cd "$ASSETS_DIR"
  sha256sum STOQWISE-main-release.apk STOQWISE-sms-gateway-release.apk > SHA256SUMS.txt
)

if [ ! -s "$ASSETS_DIR/SHA256SUMS.txt" ]; then
  fail_check "Release Checksums" "SHA256SUMS.txt" "test -s SHA256SUMS.txt" "1" "Empty or missing SHA256SUMS.txt" \
    "Non-empty SHA256SUMS.txt with 2 APK entries" "Empty or missing" \
    "sha256sum generation failed to write checksums."
fi

SUMS_LINE_COUNT="$(wc -l < "$ASSETS_DIR/SHA256SUMS.txt" | xargs)"
if [ "$SUMS_LINE_COUNT" -ne 2 ]; then
  fail_check "Release Checksums" "SHA256SUMS.txt" "wc -l SHA256SUMS.txt" "1" "$(cat "$ASSETS_DIR/SHA256SUMS.txt")" \
    "Exactly 2 checksum lines" "$SUMS_LINE_COUNT lines" \
    "SHA256SUMS.txt contains unexpected extra or missing entries."
fi

SUMS_VERIFY_RC=0
SUMS_VERIFY_OUT=""
set +e
SUMS_VERIFY_OUT="$(cd "$ASSETS_DIR" && sha256sum -c --strict SHA256SUMS.txt 2>&1)"
SUMS_VERIFY_RC=$?
set -e
printf '%s\n' "$SUMS_VERIFY_OUT"
if [ "$SUMS_VERIFY_RC" -ne 0 ]; then
  fail_check "Release Checksums" "SHA256SUMS.txt" "sha256sum -c --strict SHA256SUMS.txt" "$SUMS_VERIFY_RC" "$SUMS_VERIFY_OUT" \
    "All checksums OK (exit 0)" "Checksum mismatch or format error (exit $SUMS_VERIFY_RC)" \
    "Final APK artifact changed after checksum generation or SHA256SUMS.txt contains an invalid filename/digest."
fi

SUM_MAIN_FROM_FILE="$(awk '$2 == "STOQWISE-main-release.apk" { print tolower($1); exit }' "$ASSETS_DIR/SHA256SUMS.txt")"
SUM_GW_FROM_FILE="$(awk '$2 == "STOQWISE-sms-gateway-release.apk" { print tolower($1); exit }' "$ASSETS_DIR/SHA256SUMS.txt")"
if [ "$SUM_MAIN_FROM_FILE" != "$MAIN_SHA256" ] || [ "$SUM_GW_FROM_FILE" != "$GW_SHA256" ]; then
  fail_check "Release Checksums" "SHA256SUMS.txt" "Cross-check parsed SHA256SUMS.txt" "1" \
    "file_main=$SUM_MAIN_FROM_FILE file_gw=$SUM_GW_FROM_FILE" \
    "main=$MAIN_SHA256 gw=$GW_SHA256" "Mismatch" \
    "Parsed digest inside SHA256SUMS.txt does not match verified APK SHA-256."
fi

VERIFICATION_TABLE=$(cat <<EOF
| Check | STOQWISE Main App | STOQWISE SMS Gateway |
| --- | --- | --- |
| APK exists | true (\`STOQWISE-main-release.apk\`) | true (\`STOQWISE-sms-gateway-release.apk\`) |
| APK readable | true (${MAIN_SIZE} bytes) | true (${GW_SIZE} bytes) |
| Package ID | \`${MAIN_PKG}\` | \`${GW_PKG}\` |
| Version code | \`${MAIN_VER_CODE}\` | \`${GW_VER_CODE}\` |
| Version name | \`${MAIN_VER_NAME}\` | \`${GW_VER_NAME}\` |
| Minimum SDK | API ${MAIN_MIN_SDK} | API ${GW_MIN_SDK} |
| Target SDK | API ${MAIN_TARGET_SDK} | API ${GW_TARGET_SDK} |
| Signature v2 | ${MAIN_V2} | ${GW_V2} |
| Signature v3 | ${MAIN_V3} | ${GW_V3} |
| Signer count | ${MAIN_SIGNERS} | ${GW_SIGNERS} |
| ZIP alignment | verified (\`zipalign -c -p 4\`) | verified (\`zipalign -c -p 4\`) |
| SHA-256 | \`${MAIN_SHA256}\` | \`${GW_SHA256}\` |
EOF
)

{
  echo "STOQWISE Android Release Verification Report"
  echo "=========================================="
  echo "Release Tag: $RESOLVED_RELEASE_TAG"
  echo "Release Date (UTC): $RELEASE_DATE_UTC"
  echo "Git Commit: $GIT_COMMIT_SHA"
  echo ""
  echo "--- 1. STOQWISE Main App (com.stoqwise.app) ---"
  "$APKSIGNER" verify --verbose --print-certs "$ASSETS_DIR/STOQWISE-main-release.apk"
  echo "package: name='com.stoqwise.app' versionCode='$MAIN_VER_CODE' versionName='$MAIN_VER_NAME'"
  echo "application-label:'$MAIN_APP_LABEL'"
  echo "sdkVersion:'$MAIN_MIN_SDK'"
  echo "targetSdkVersion:'$MAIN_TARGET_SDK'"
  echo ""
  echo "--- 2. STOQWISE SMS Gateway (com.stoqwise.smsgateway) ---"
  "$APKSIGNER" verify --verbose --print-certs "$ASSETS_DIR/STOQWISE-sms-gateway-release.apk"
  echo "package: name='com.stoqwise.smsgateway' versionCode='$GW_VER_CODE' versionName='$GW_VER_NAME'"
  echo "application-label:'$GW_APP_LABEL'"
  echo "sdkVersion:'$GW_MIN_SDK'"
  echo "targetSdkVersion:'$GW_TARGET_SDK'"
  echo "$GW_ABIS"
  echo ""
  echo "--- SHA-256 Checksums ---"
  cat "$ASSETS_DIR/SHA256SUMS.txt"
  echo ""
  echo "--- sha256sum -c --strict SHA256SUMS.txt ---"
  printf '%s\n' "$SUMS_VERIFY_OUT"
  echo ""
  echo "--- Verification Summary Table ---"
  printf '%s\n' "$VERIFICATION_TABLE"
} > "$ASSETS_DIR/verification-report.txt"

{
  printf "## STOQWISE Android Release (%s)\n\n" "$RESOLVED_RELEASE_TAG"
  printf -- "- **Release Date (UTC):** %s\n" "$RELEASE_DATE_UTC"
  printf -- "- **Repository Commit:** \`%s\`\n" "$GIT_COMMIT_SHA"
  printf -- "- **SHA256SUMS Verification:** \`sha256sum -c --strict SHA256SUMS.txt\` passed (2/2 APKs)\n\n"
  printf "%s\n\n" "$VERIFICATION_TABLE"
  printf "### 1. STOQWISE Main App (\`com.stoqwise.app\`)\n"
  printf -- "- **APK Asset:** \`STOQWISE-main-release.apk\`\n"
  printf -- "- **Version:** \`v%s\` (versionCode \`%s\`)\n" "$MAIN_VER_NAME" "$MAIN_VER_CODE"
  printf -- "- **SDK Compatibility:** minSdk \`API %s\` · targetSdk \`API %s\`\n" "$MAIN_MIN_SDK" "$MAIN_TARGET_SDK"
  printf -- "- **APK Size:** %s bytes\n" "$MAIN_SIZE"
  printf -- "- **APK SHA-256:** \`%s\`\n" "$MAIN_SHA256"
  printf -- "- **Signing Certificate SHA-256:** \`%s\`\n" "$MAIN_CERT_SHA256"
  printf -- "- **Signature Verification:** Verified via \`apksigner\` (v2=%s, v3=%s, signers=%s) & \`zipalign\`\n\n" "$MAIN_V2" "$MAIN_V3" "$MAIN_SIGNERS"
  printf "### 2. STOQWISE SMS Gateway (\`com.stoqwise.smsgateway\`)\n"
  printf -- "- **APK Asset:** \`STOQWISE-sms-gateway-release.apk\`\n"
  printf -- "- **Version:** \`v%s\` (versionCode \`%s\`)\n" "$GW_VER_NAME" "$GW_VER_CODE"
  printf -- "- **SDK Compatibility:** minSdk \`API %s\` · targetSdk \`API %s\`\n" "$GW_MIN_SDK" "$GW_TARGET_SDK"
  printf -- "- **APK Size:** %s bytes\n" "$GW_SIZE"
  printf -- "- **APK SHA-256:** \`%s\`\n" "$GW_SHA256"
  printf -- "- **Signing Certificate SHA-256:** \`%s\`\n" "$GW_CERT_SHA256"
  printf -- "- **Signature Verification:** Verified via \`apksigner\` (v2=%s, v3=%s, signers=%s) & \`zipalign\`\n" "$GW_V2" "$GW_V3" "$GW_SIGNERS"
} > "$RUNNER_TEMP/release-notes.md"
