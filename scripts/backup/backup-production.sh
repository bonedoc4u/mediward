#!/bin/bash
# Full backup of the MediWard production database into ONE locked file.
#
#   PROD_PROJECT_REF=<ref> scripts/backup/backup-production.sh
#
# It only reads from production. It saves every table, the staff logins, the
# table structure and the X-ray files, straight into an encrypted disk image
# (AES-256) in ~/MediWard-Backups. Nothing is written unlocked on the way.
# Prove a backup with test-restore.sh: an untested backup is not a backup.
#
# NOT saved: Supabase project settings, edge function secrets, vault secrets,
# and sign-in sessions (after a restore everybody signs in again).
#
# BACKUP_SOURCE=local (with BACKUP_WORKDIR) reads a local test database instead.
set -euo pipefail
umask 077
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

DEST="${BACKUP_DIR:-$HOME/MediWard-Backups}"
if [ "${BACKUP_SOURCE:-production}" = local ]; then
  TARGET=(--workdir "${BACKUP_WORKDIR:?}"); NAME="mediward-LOCALTEST"
else
  : "${PROD_PROJECT_REF:?Set PROD_PROJECT_REF to the production project ref}"
  TARGET=(--workdir "$REPO" "--remote=$PROD_PROJECT_REF"); NAME="mediward"
fi

# The GitHub repository is public, and these folders may sync to iCloud.
mkdir -p "$DEST"; chmod 700 "$DEST"; DEST="$(cd "$DEST" && pwd -P)"
git -C "$DEST" rev-parse --is-inside-work-tree >/dev/null 2>&1 && stop "Backups must not be kept inside a code folder: $DEST"
case "$DEST/" in
  "$HOME/Desktop/"*|"$HOME/Documents/"*|*"/Mobile Documents/"*) stop "This folder may sync to iCloud: $DEST" ;;
esac

IMAGE="$DEST/$NAME-$(date +%Y-%m-%d-%H%M).sparseimage"
[ -e "$IMAGE" ] && stop "A backup from this minute already exists."
DONE=0
finish() {
  close_image
  if [ "$DONE" = 0 ] && [ -e "$IMAGE" ]; then rm -f "$IMAGE"; say "The unfinished backup was removed."; fi
  stop_podman_if_started
}
trap finish EXIT

say "MediWard backup → $IMAGE"
say "Choose a passphrase of at least 12 characters and save it in your password manager."
say "Without it, nobody can open this backup."
ask_passphrase "Passphrase:";       first="$PASSPHRASE"
[ "${#first}" -ge 12 ] || stop "Too short: at least 12 characters."
ask_passphrase "Same passphrase again:"
[ "$PASSPHRASE" = "$first" ] || stop "The two passphrases are different."
unset first

need_tools
printf '%s' "$PASSPHRASE" | hdiutil create -size 20g -type SPARSE -encryption AES-256 -stdinpass \
  -fs APFS -volname "$NAME-backup" "$IMAGE" -quiet || stop "Could not create the locked file."
open_image "$IMAGE"
unset PASSPHRASE
touch "$VOLUME/.metadata_never_index"
LOG="$VOLUME/backup.log"

fingerprint() {
  supabase db query --read-only "${TARGET[@]}" -f "$HERE/fingerprint.sql" --output-format json 2>>"$LOG" | py read > "$1" \
    || stop "Could not read the database."
}
dump() { supabase db dump "${TARGET[@]}" "$@" >>"$LOG" 2>&1 || stop "Saving the database failed."; }

say "1/4 Counting what is there…"
fingerprint "$VOLUME/fingerprint.json"

say "2/4 Saving the database…"
dump -f "$VOLUME/schema.sql"
# storage.objects is left out on purpose: uploading the files recreates it.
dump --data-only -f "$VOLUME/data.sql" \
  -x storage.objects,auth.sessions,auth.refresh_tokens,auth.mfa_amr_claims,auth.flow_state,auth.one_time_tokens,auth.audit_log_entries
cp -R "$REPO/supabase/migrations" "$VOLUME/migrations"
cp "$REPO/supabase/config.toml" "$VOLUME/config.toml"

say "3/4 Saving the X-ray files…"
mkdir "$VOLUME/files"
expected="$(py files "$VOLUME/fingerprint.json")"
if [ "$expected" -gt 0 ]; then
  supabase storage cp --experimental -r "${TARGET[@]}" ss:///radiology "$VOLUME/files/" >>"$LOG" 2>&1 || stop "Saving the X-ray files failed."
fi
saved="$(find "$VOLUME/files" -type f | wc -l | tr -d ' ')"
[ "$saved" = "$expected" ] || stop "The database lists $expected files but $saved were saved."
(cd "$VOLUME/files" && find . -type f -print0 | sort -z | xargs -0 shasum -a 256) > "$VOLUME/files.sha256"

say "4/4 Checking that nobody changed anything meanwhile…"
fingerprint "$VOLUME/fingerprint-after.json"
py compare "$VOLUME/fingerprint.json" "$VOLUME/fingerprint-after.json" \
  || stop "Somebody saved something during the backup. Run it again at a quiet moment."

close_image
DONE=1
say ""
say "SAVED: $IMAGE ($(du -h "$IMAGE" | cut -f1 | tr -d ' '))"
say "Now prove it: scripts/backup/test-restore.sh \"$IMAGE\""
say "Then copy the file to a USB drive kept somewhere safe."
