#!/bin/bash
# Prove that a backup can be restored, without touching production.
#
#   scripts/backup/test-restore.sh ~/MediWard-Backups/mediward-….sparseimage
#
# Builds a throwaway database on this Mac, loads the backup into it, compares
# every table with the fingerprint taken from the original, and deletes the
# throwaway again. It prints counts and "identical / different" only.
set -euo pipefail
umask 077
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

IMAGE="${1:?Give the backup file to test}"
[ -f "$IMAGE" ] || stop "No such file: $IMAGE"
PROJECT="mediward-restore-test"
WORK="$(mktemp -d)"
UP=0

finish() {
  if [ "$UP" = 1 ]; then
    say "Deleting the throwaway database…"
    supabase stop --no-backup --workdir "$WORK" >/dev/null 2>&1 || true
    if podman ps -a --format '{{.Names}}' | grep -q "$PROJECT" || podman volume ls --format '{{.Name}}' | grep -q "$PROJECT"; then
      say "WARNING: part of the throwaway database is still on this Mac. Remove it: supabase stop --no-backup --project-id $PROJECT"
    fi
  fi
  close_image
  rm -rf "$WORK"
  stop_podman_if_started
}
trap finish EXIT

ask_passphrase "Passphrase of this backup:"
need_tools
open_image "$IMAGE" -readonly
unset PASSPHRASE

podman ps -a --format '{{.Names}}' | grep -q "$PROJECT" && stop "An earlier restore test is still there."

say "1/4 Building an empty throwaway database…"
mkdir -p "$WORK/supabase"
cp -R "$VOLUME/migrations" "$WORK/supabase/migrations"
# Own name and own ports, so it can never meet another local database.
sed -E "s/^project_id = .*/project_id = \"$PROJECT\"/; s/= 543([0-9]{2})/= 573\1/" "$VOLUME/config.toml" > "$WORK/supabase/config.toml"
UP=1
supabase start --workdir "$WORK" -x studio,postgres-meta,edge-runtime,imgproxy,mailpit,logflare,vector,supavisor,realtime \
  >"$WORK/start.log" 2>&1 || stop "The throwaway database did not start: $(grep -iE 'error|fail' "$WORK/start.log" | head -2)"

# VERBOSITY sqlstate: an error shows a code and line number, never patient data.
sql() { podman exec -i "supabase_db_$PROJECT" psql -U postgres -d postgres -q -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate "$@"; }

say "2/4 Loading the backup…"
{
  echo "SET client_min_messages = error;"
  # The structure files put a few rows of their own in; start from nothing.
  echo "DO \$\$ DECLARE t text; BEGIN
          FOR t IN SELECT format('public.%I', tablename) FROM pg_tables WHERE schemaname = 'public' LOOP
            EXECUTE 'TRUNCATE ' || t || ' CASCADE'; END LOOP; END \$\$;"
  echo "SET session_replication_role = replica; DELETE FROM storage.buckets; DELETE FROM auth.users;"
  cat "$VOLUME/data.sql"
} | sql --single-transaction >/dev/null 2>"$WORK/load.log" || stop "The backup did not load: $(grep -m1 ERROR "$WORK/load.log")"

say "3/4 Restoring the X-ray files…"
# The type and size limits also stop a restore: an iPhone photo (HEIC) is put
# back without its type, and older files may be larger. Lift them meanwhile.
limits="$(sql -tA -c "SELECT format('UPDATE storage.buckets SET file_size_limit = %L, allowed_mime_types = %L WHERE id = %L;', file_size_limit, allowed_mime_types, id) FROM storage.buckets")"
sql -c "UPDATE storage.buckets SET file_size_limit = NULL, allowed_mime_types = NULL"
for bucket in "$VOLUME"/files/*/; do
  [ -d "$bucket" ] || continue
  supabase storage cp --experimental -r --workdir "$WORK" "${bucket%/}" ss:/// >>"$WORK/files.log" 2>&1 || stop "The X-ray files did not upload."
done
printf '%s\n' "$limits" | sql
mkdir "$WORK/files"
if [ -s "$VOLUME/files.sha256" ]; then
  supabase storage cp --experimental -r --workdir "$WORK" ss:///radiology "$WORK/files/" >>"$WORK/files.log" 2>&1 || stop "The X-ray files could not be read back."
  (cd "$WORK/files" && shasum -a 256 -c "$VOLUME/files.sha256" >/dev/null 2>&1) || stop "The X-ray files are NOT identical."
fi

say "4/4 Comparing with the original…"
failed=0
supabase db query --read-only --workdir "$WORK" -f "$HERE/fingerprint.sql" --output-format json 2>/dev/null | py read > "$WORK/fingerprint.json"
py compare "$VOLUME/fingerprint.json" "$WORK/fingerprint.json" || failed=1
supabase db dump --workdir "$WORK" -f "$WORK/schema.sql" >/dev/null 2>&1 || stop "The restored structure could not be read."
py structure "$VOLUME/schema.sql" "$WORK/schema.sql" || failed=1
say "  Identical: $(wc -l < "$VOLUME/files.sha256" | tr -d ' ') X-ray files."

say ""
if [ "$failed" = 0 ]; then say "PASSED: this backup restores completely."; else say "FAILED: do not rely on this backup."; exit 1; fi
