#!/usr/bin/env bash
# Makes an Android signing key, locked with $SIGNING_PASSWORD, and prints the
# fingerprint of its certificate. Usage: SIGNING_PASSWORD=… new-key.sh <file.p12>
set -euo pipefail
umask 077
[ -n "${SIGNING_PASSWORD:-}" ] || { echo "SIGNING_PASSWORD is empty" >&2; exit 1; }
[ ! -e "$1" ] || { echo "$1 already exists" >&2; exit 1; }
# The unlocked key stays in memory: only the locked file is written.
key=$(openssl genrsa 4096 2>/dev/null)
# 50 years: Android needs the same key for every update, for as long as the app lives.
cert=$(printf '%s\n' "$key" | openssl req -x509 -new -key /dev/stdin -sha256 -days 18250 -subj "/CN=MediWard")
printf '%s\n%s\n' "$key" "$cert" | openssl pkcs12 -export -name mediward -out "$1" \
  -keypbe AES-256-CBC -certpbe AES-256-CBC -macalg sha256 -passout env:SIGNING_PASSWORD
"$(dirname "$0")/fingerprint.sh" "$1"
