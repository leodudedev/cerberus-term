#!/bin/sh
#
# Second half of the macOS in-app update: wait for Cerberus to quit, install the
# download it already verified, open it again. Started detached by
# src/main/updater.ts, which copies this file and install.sh out of the bundle
# first — sh reads a script as it runs it, and the bundle is about to be replaced.
#
#   update-helper.sh PID DIR APP LOG RESULT MAX_WAIT
#
#   PID       the running app
#   DIR       holds install.sh and what its --download-only left there
#   APP       the bundle to open afterwards
#   LOG       everything printed here ends up in it
#   RESULT    one word for the next launch to read: installed, failed, timeout
#   MAX_WAIT  seconds to wait for PID
#
# No `set -e`: once the app has quit, every path has to reach the reopen.
set -u

[ $# -eq 6 ] || exit 2
PID="$1"
DIR="$2"
APP="$3"
LOG="$4"
RESULT="$5"
MAX_WAIT="$6"

exec >"$LOG" 2>&1 </dev/null

say() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }

# Written whole before it gets its name: the app opened below reads it at once.
finish() {
  say "result: $1"
  printf '%s\n' "$1" >"${RESULT}.tmp" && mv -f "${RESULT}.tmp" "$RESULT"
  # By name rather than rm -rf on a path that came in as an argument.
  rm -f "$DIR"/Cerberus-mac-*.zip "$DIR"/SHA256SUMS-*.txt "$DIR/install.sh" "$DIR/update-helper.sh"
  rmdir "$DIR"
}

say "waiting for Cerberus (pid $PID) to quit"
waited=0
while kill -0 "$PID" 2>/dev/null; do
  if [ "$waited" -ge "$MAX_WAIT" ]; then
    say "still running after ${MAX_WAIT}s, giving up: nothing was changed"
    finish timeout
    exit 1
  fi
  sleep 1
  waited=$((waited + 1))
done

say "installing"
if sh "$DIR/install.sh" --from "$DIR" --no-sudo; then
  finish installed
else
  finish failed
fi

# LaunchServices can refuse for a moment while it still has the old process on
# its books.
tries=0
until open "$APP"; do
  tries=$((tries + 1))
  if [ "$tries" -ge 5 ]; then
    say "couldn't reopen $APP"
    exit 1
  fi
  sleep 1
done
say "reopened $APP"
