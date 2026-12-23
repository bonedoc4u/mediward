# Shared by backup-production.sh and test-restore.sh. Sourced, not run.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HERE="$REPO/scripts/backup"
VOLUME=""
STARTED_PODMAN=0

say()  { printf '%s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
py()   { /usr/bin/python3 -I "$HERE/fingerprint.py" "$@"; }

need_tools() {
  for t in supabase podman hdiutil /usr/bin/python3; do
    command -v "$t" >/dev/null || stop "\"$t\" is not installed on this Mac."
  done
  if ! podman info >/dev/null 2>&1; then
    say "Starting Podman…"
    podman machine start >/dev/null 2>&1 || stop "Podman did not start."
    STARTED_PODMAN=1
  fi
  DOCKER_HOST="unix://$(podman machine inspect --format '{{.ConnectionInfo.PodmanSocket.Path}}')"
  export DOCKER_HOST
}

# Asks on the keyboard; never shown, stored, or passed on a command line.
ask_passphrase() { # $1 = question
  printf '%s ' "$1" >&2
  IFS= read -rs PASSPHRASE; printf '\n' >&2
}

open_image() { # $1 = image, $2… = extra options. Sets VOLUME.
  local image="$1"; shift
  VOLUME="$(printf '%s' "$PASSPHRASE" | hdiutil attach "$image" -stdinpass -nobrowse "$@" 2>/dev/null | sed -n 's|.*\(/Volumes/.*\)$|\1|p' | tail -1)" || true
  [ -n "$VOLUME" ] || stop "The locked file did not open. Is the passphrase right?"
}

close_image() {
  [ -z "$VOLUME" ] && return 0
  hdiutil detach "$VOLUME" -quiet 2>/dev/null || { sleep 2; hdiutil detach "$VOLUME" -force -quiet; }
  VOLUME=""
}

stop_podman_if_started() {
  [ "$STARTED_PODMAN" = 1 ] && podman machine stop >/dev/null 2>&1
  return 0
}
