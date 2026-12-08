#!/usr/bin/env bash
# Wait until a freshly booted Android emulator is usable before a CI replay
# runs on it. Generic: it reads nothing from the app, so copy it next to
# ci/replay.sh. Both showcase-replay.yml and the Notesnook case study
# (case-study-notesnook.yml, #374) run this one copy.
#
# Usage: bash ci/settle-emulator.sh
#
# "Boot completed" is not "ready": on a loaded CI runner, System UI or the
# launcher (Quickstep) often hits an ANR in the first minute, and its
# "isn't responding" dialog then covers every screen. The case study's first
# recorded dispatch lost 5 of its 10 runs to that dialog, and showcase replay
# run 48112521567 lost all 16 Android scenarios to it, every scenario failing
# at its first wait. A dialog over the app is not a result of the app or of
# glight, so this script takes it off the measurement:
#
#   1. turns error dialogs off (settings global hide_error_dialogs 1), so an
#      ANR raised after this point shows no dialog;
#   2. answers "Wait" on any ANR dialog already showing;
#   3. returns once a window other than an ANR dialog has held focus for
#      SETTLE_STABLE consecutive checks (default 5, SETTLE_INTERVAL seconds
#      apart, default 3).
#
# Exits 0 when settled, 1 when SETTLE_TIMEOUT seconds (default 180) pass
# first: a device that never settles is a broken harness, not a result.
set -u

timeout="${SETTLE_TIMEOUT:-180}"
stable_needed="${SETTLE_STABLE:-5}"
interval="${SETTLE_INTERVAL:-3}"
deadline=$((SECONDS + timeout))

adb shell settings put global hide_error_dialogs 1 || true

# Tap the centre of the ANR dialog's "Wait" button, read from a UI dump.
answer_wait() {
  adb shell uiautomator dump /sdcard/settle.xml > /dev/null 2>&1 || return 0
  local box
  box="$(adb shell cat /sdcard/settle.xml 2>/dev/null \
    | grep -o 'text="Wait"[^>]*bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' \
    | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | head -n 1)"
  [ -n "$box" ] || return 0
  local x1 y1 x2 y2
  read -r x1 y1 x2 y2 <<< "$(printf '%s' "$box" | tr -c '0-9' ' ')"
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2)) || true
}

stable=0
while [ "$SECONDS" -lt "$deadline" ]; do
  focus="$(adb shell dumpsys window 2> /dev/null | grep -m 1 'mCurrentFocus=')"
  if printf '%s' "$focus" | grep -q 'Not Responding'; then
    echo "settle: ANR dialog in focus: ${focus#*mCurrentFocus=}" >&2
    stable=0
    answer_wait
  elif [ -n "$focus" ] && ! printf '%s' "$focus" | grep -q 'mCurrentFocus=null'; then
    stable=$((stable + 1))
    if [ "$stable" -ge "$stable_needed" ]; then
      echo "settle: settled on ${focus#*mCurrentFocus=}" >&2
      exit 0
    fi
  else
    stable=0
  fi
  sleep "$interval"
done
echo "settle: the emulator did not settle within ${timeout}s" >&2
exit 1
