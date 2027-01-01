#!/usr/bin/env bash
# Takes the light and dark screenshots of each demo-mode screen on one
# simulator, for the Screenshots job of .github/workflows/ios.yml.
#
# GRE-10607 (register row 841): when `simctl io screenshot` fails with "Timeout
# waiting for screen surfaces", the simulator lost its screen (run 53166504565).
# The simulator is then restarted, the same screen launched again and that
# screenshot taken one more time. A second failure, any other screenshot error,
# and any install or launch error fail at once: those can be a real app fault.
# Tested with a fake xcrun by scripts/ios-take-screenshots.test.mjs.
#
# Usage: ios/scripts/take-screenshots.sh <simulator udid> <GSAM.app> <output folder>
set -euo pipefail
usage="usage: take-screenshots.sh <simulator udid> <GSAM.app> <output folder>"
udid="${1:?$usage}"
app="${2:?$usage}"
out="${3:?$usage}"
lost_screen="Timeout waiting for screen surfaces"
shot_log=$(mktemp)
trap 'rm -f "$shot_log"' EXIT

stamp() { echo "[$(date -u +%H:%M:%S)] $*"; }

boot() {
  xcrun simctl boot "$udid" 2>/dev/null || true
  xcrun simctl bootstatus "$udid" -b
  xcrun simctl status_bar "$udid" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 || true
}

launch() {
  xcrun simctl launch --terminate-running-process "$udid" com.greatstone.gsam -GSAMDemo "$1"
  sleep 4
}

# Keeps simctl's output in the job log and in $shot_log; returns simctl's status.
screenshot() {
  xcrun simctl io "$udid" screenshot "$1" 2>&1 | tee "$shot_log"
}

shoot() {
  local screen="$1" appearance="$2" status=0
  local file="$out/${screen}-${appearance}.png"
  stamp "$screen-$appearance"
  launch "$screen"
  screenshot "$file" || status=$?
  if [ "$status" -eq 0 ]; then return 0; fi
  if ! grep -qF "$lost_screen" "$shot_log"; then return "$status"; fi

  stamp "RETRY $screen-$appearance: the simulator lost its screen (\"$lost_screen\"). Restarting it and taking this screenshot one more time."
  xcrun simctl shutdown "$udid" || true
  boot
  xcrun simctl ui "$udid" appearance "$appearance"
  launch "$screen"
  screenshot "$file"
  stamp "RETRY $screen-$appearance: worked"
}

mkdir -p "$out"
stamp "boot"
boot
stamp "install"
xcrun simctl install "$udid" "$app"
for appearance in light dark; do
  xcrun simctl ui "$udid" appearance "$appearance"
  for screen in signIn messages chat decisions triage answer tasks agents team blocked empty error; do
    shoot "$screen" "$appearance"
  done
done
stamp "done"
ls -l "$out"
