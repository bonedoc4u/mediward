#!/usr/bin/env bash
# Opens a signing key with $SIGNING_PASSWORD and prints its certificate's SHA-256.
set -euo pipefail
openssl pkcs12 -in "$1" -nokeys -passin env:SIGNING_PASSWORD 2>/dev/null \
  | openssl x509 -noout -fingerprint -sha256 | sed 's/.*=//' | tr -d ':' | tr 'A-F' 'a-f'
