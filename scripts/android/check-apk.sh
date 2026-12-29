#!/usr/bin/env bash
# Checks a finished Android app before anybody gets it.
# Usage: check-apk.sh <file.apk> <version, like 1.2.3> <SHA-256 of our signing certificate>
set -euo pipefail
apk=$1; version=$2; want=$(printf '%s' "${3:-}" | tr -d ': ' | tr 'A-F' 'a-f')
tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 | sort -V | tail -1)
stop() { echo "::error::$1"; exit 1; }

[ -n "$want" ] || stop "The fingerprint of the signing key is not set (ANDROID_CERT_SHA256)."
signed=$("$tools/apksigner" verify --print-certs "$apk") || stop "The app is not signed properly."
got=$(printf '%s\n' "$signed" | sed -n 's/.*certificate SHA-256 digest: //p' | sort -u)
[ "$got" = "$want" ] || stop "The app is signed with a different key ($got). Phones would refuse it as an update."

about=$("$tools/aapt2" dump badging "$apk")
IFS=. read -r a b c <<< "$version"
grep -q "^package: name='com.mediward.app' versionCode='$((10#$a * 1000000 + 10#$b * 1000 + 10#$c))' versionName='$version'" <<< "$about" \
  || stop "Wrong app name or version: $(head -1 <<< "$about")"
if grep -q '^application-debuggable' <<< "$about"; then stop "This is a test build: its data can be read over a cable."; fi
config=$(unzip -p "$apk" assets/capacitor.config.json)
if [ "$(jq -r '.android.webContentsDebuggingEnabled // false' <<< "$config")" != false ]; then stop "Page inspection is switched on."; fi
echo "OK: com.mediward.app $version, our key, not a test build."
