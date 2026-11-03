#!/usr/bin/env bash
# ---------------------------------------------------------------------------
#  Orcanos Gmail Extension - local test launcher (macOS)  — same as run.bat
#
#  If the test Chrome is already running (DevTools port 9222), hot-reloads the
#  extension and hard-refreshes Gmail tabs — no restart, Gmail stays signed in.
#  Otherwise (or with --restart) kills Chrome started by this script (test
#  profile only), then starts Chrome with a persistent test profile + the
#  unpacked ./extension, opening Gmail.
#  First run: sign in to Gmail; the profile lives in ~/.orcanos-gmail-test.
#
#  Usage: ./run.sh            hot-reload if running, else launch
#         ./run.sh --restart  always kill + relaunch Chrome
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
EXT_DIR="$ROOT/extension"
PROFILE_DIR="$HOME/.orcanos-gmail-test"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
DEBUG_PORT=9222

[[ -x "$CHROME" ]] || { echo "[ERROR] Google Chrome not found at $CHROME"; exit 1; }
[[ -f "$EXT_DIR/manifest.json" ]] || { echo "[ERROR] Extension not found at $EXT_DIR"; exit 1; }

if [[ "${1:-}" != "--restart" ]]; then
  rc=0
  python3 "$ROOT/tools/cdp_reload.py" "$EXT_DIR" "$DEBUG_PORT" || rc=$?
  [[ $rc -eq 0 ]] && exit 0
  [[ $rc -eq 2 ]] || echo "[WARN] Hot reload failed — falling back to a full restart"
fi

echo "Stopping previous Orcanos test Chrome instances..."
pkill -f -- "--user-data-dir=$PROFILE_DIR" 2>/dev/null || true
sleep 2
rm -f "$PROFILE_DIR/SingletonLock"

EXT_VER="$(grep -m1 '"version"' "$EXT_DIR/manifest.json" | sed -E 's/.*"([0-9.]+)".*/\1/')"
echo "Launching Chrome with Orcanos extension v$EXT_VER"
echo "  Extension: $EXT_DIR"
echo "  Profile:   $PROFILE_DIR"

"$CHROME" \
  --user-data-dir="$PROFILE_DIR" \
  --disable-features=DisableLoadExtensionCommandLineSwitch \
  --load-extension="$EXT_DIR" \
  --no-first-run \
  --no-default-browser-check \
  --remote-debugging-port="$DEBUG_PORT" \
  "https://mail.google.com/" \
  "chrome://extensions/" >/dev/null 2>&1 &
disown

cat <<EOF

Chrome started.
 - Sign in to Gmail in that window (first run only).
 - In the chrome://extensions tab, confirm "Orcanos" is listed and enabled.
   If it is NOT listed (newer Chrome blocks --load-extension):
     turn on Developer mode > Load unpacked > select:
     $EXT_DIR
   (one time only - it stays loaded in this test profile)
 - After code changes: Reload the extension, then Cmd+Shift+R in Gmail,
   or just run this script again (hot-reloads; --restart to relaunch Chrome).
 - VS Code "Attach to Chrome" works on port 9222.
EOF
