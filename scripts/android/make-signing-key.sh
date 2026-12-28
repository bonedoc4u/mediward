#!/usr/bin/env bash
# Makes MediWard's Android signing key, once. Run on your Mac.
#   • the password goes into this Mac's Keychain ("MediWard signing key")
#   • the locked key file goes into ~/MediWard-Signing-Key/
#   • GitHub gets both as protected settings, to sign releases with
# Never makes a second key: phones accept updates only from the first one. Run
# again, it sends the same key to GitHub again (after a dropped connection).
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
repo=${MEDIWARD_REPO:-bonedoc4u/mediward}
item="MediWard signing key"
folder="$HOME/MediWard-Signing-Key"; key="$folder/mediward-signing-key.p12"
stop() { printf '\nSTOPPED: %s\n' "$1" >&2; exit 1; }

gh auth status > /dev/null 2>&1 || stop "GitHub is not signed in on this Mac (gh auth login)."
known=$(gh variable list --repo "$repo" --json name,value --jq '.[] | select(.name == "ANDROID_CERT_SHA256") | .value') \
  || stop "GitHub could not be read. Check the internet connection and try again."
SIGNING_PASSWORD=$(security find-generic-password -s "$item" -a mediward -w 2>/dev/null || true)

if [ -e "$key" ]; then
  [ -n "$SIGNING_PASSWORD" ] || stop "The key file is there, but its password is not in the Keychain. Nothing was changed."
  echo "The signing key exists already. Using it."
else
  [ -z "$known" ] || stop "GitHub already has a signing key, but its file is not on this Mac. Copy it back from your USB drive to $folder. Nothing was changed."
  if [ -z "$SIGNING_PASSWORD" ]; then
    SIGNING_PASSWORD=$(openssl rand -hex 24)
    # Through stdin, so the password never shows in the list of running programs.
    printf 'add-generic-password -s "%s" -a mediward -w %s\n' "$item" "$SIGNING_PASSWORD" | security -i > /dev/null
    [ "$(security find-generic-password -s "$item" -a mediward -w 2>/dev/null)" = "$SIGNING_PASSWORD" ] \
      || stop "The password could not be saved in the Keychain. No key was made."
  fi
  export SIGNING_PASSWORD
  mkdir -p "$folder"
  "$here/new-key.sh" "$key" > /dev/null
fi
export SIGNING_PASSWORD

cert=$("$here/fingerprint.sh" "$key") && [ ${#cert} = 64 ] || stop "The key file does not open with the password in the Keychain. Nothing was sent."
[ -z "$known" ] || [ "$known" = "$cert" ] || stop "GitHub has a different signing key. Nothing was sent."

base64 < "$key" | tr -d '\n' | gh secret set ANDROID_SIGNING_KEY --repo "$repo" > /dev/null || stop "GitHub did not take the key. Run this again."
printf '%s' "$SIGNING_PASSWORD" | gh secret set ANDROID_SIGNING_PASSWORD --repo "$repo" > /dev/null || stop "GitHub did not take the password. Run this again."
gh variable set ANDROID_CERT_SHA256 --repo "$repo" --body "$cert" > /dev/null || stop "GitHub did not take the fingerprint. Run this again."

cat <<TXT

SAVED. The key's fingerprint (not secret): $cert

Now keep a copy outside this Mac. Without it, a lost Mac means every phone has
to remove MediWard and install it anew:
  1. copy the folder $folder to a USB drive
  2. in the Keychain Access app, look up "$item" and
     write its password into your password manager
TXT
