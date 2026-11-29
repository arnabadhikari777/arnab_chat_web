#!/usr/bin/env bash
# Verifies a built APK instead of trusting that "the Gradle task finished".
#   verify_apk.sh <apk-directory> <package-id> <version-code> <version-name>
# Checks: exactly one APK, non-empty, valid zip with classes.dex + AndroidManifest.xml, package id, versionCode,
# versionName, and a valid APK signature. Prints no secrets (only package/version/size and the signer's SHA-256).
set -euo pipefail

dir="$1"; want_pkg="$2"; want_code="$3"; want_name="$4"
fail() { echo "::error title=APK verification failed::$*"; echo "APK verification FAILED: $*" >&2; exit 1; }

shopt -s nullglob
apks=("$dir"/*.apk)
[ "${#apks[@]}" -eq 1 ] || fail "expected exactly one APK in $dir, found ${#apks[@]}"
apk="${apks[0]}"

size=$(stat -c %s "$apk")
[ "$size" -gt 100000 ] || fail "$(basename "$apk") is only $size bytes"
unzip -tq "$apk" >/dev/null || fail "$(basename "$apk") is not a valid zip archive"
entries=$(unzip -Z1 "$apk")
grep -qx 'AndroidManifest.xml' <<<"$entries" || fail "AndroidManifest.xml missing from the APK"
grep -qx 'classes.dex' <<<"$entries" || fail "classes.dex missing from the APK"

bt="$ANDROID_HOME/build-tools/35.0.0"
[ -x "$bt/aapt2" ] || fail "aapt2 not found in $bt"
badging=$("$bt/aapt2" dump badging "$apk")      # whole output first: piping into head can SIGPIPE aapt2 under pipefail
badging=${badging%%$'\n'*}                         # first line holds package / versionCode / versionName
pkg=$(sed -n "s/.*package: name='\([^']*\)'.*/\1/p" <<<"$badging")
code=$(sed -n "s/.*versionCode='\([^']*\)'.*/\1/p" <<<"$badging")
name=$(sed -n "s/.*versionName='\([^']*\)'.*/\1/p" <<<"$badging")
[ "$pkg" = "$want_pkg" ] || fail "package id is '$pkg', expected '$want_pkg'"
[ "$code" = "$want_code" ] || fail "versionCode is '$code', expected '$want_code'"
[ "$name" = "$want_name" ] || fail "versionName is '$name', expected '$want_name'"

sig=$("$bt/apksigner" verify --print-certs "$apk" 2>&1) || fail "apksigner could not verify the APK signature: $(head -n 3 <<<"$sig")"
dn=$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' <<<"$sig" | head -n 1)

echo "OK  $(basename "$apk")  ${size} bytes  package=$pkg  versionCode=$code  versionName=$name  signer-sha256=${dn:-n/a}"
{
  echo "- \`$(basename "$apk")\`: ${size} bytes, package \`$pkg\`, version \`$name\` (code $code), signature valid"
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
