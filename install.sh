#!/usr/bin/env bash
# ---------------------------------------------------------------------------
#  Orcanos Gmail Extension - install into your everyday Chrome (macOS)
#
#  Copies the production build to a fixed folder:
#      ~/Library/Application Support/Orcanos/GmailExtension
#  Source: dist/orcanos-gmail-<version>.zip if ./deploy.sh built it, else ./extension
#  (dev-only files stripped either way).
#
#  Chrome does not let scripts add an unpacked extension to your own profile,
#  so the first install needs one manual "Load unpacked" (the script opens
#  chrome://extensions, reveals the folder and copies its path for you).
#  The folder never moves, so the extension ID and its settings / login stay
#  the same on every update: re-run this script, then click the reload icon on
#  the Orcanos card in chrome://extensions and refresh Gmail.
#
#  This is your normal Chrome profile - unlike ./run.sh, which uses the
#  separate test profile ~/.orcanos-gmail-test.
#
#  Usage: ./install.sh              install / update from the latest build
#         ./install.sh --source     install from ./extension even if a zip exists
#         ./install.sh --uninstall  delete the installed folder
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
EXT_DIR="$ROOT/extension"
DIST_DIR="$ROOT/dist"
INSTALL_DIR="$HOME/Library/Application Support/Orcanos/GmailExtension"
CHROME_APP="Google Chrome"

die()  { echo "[ERROR] $*" >&2; exit 1; }
info() { echo "==> $*"; }

FROM_SOURCE=0
case "${1:-}" in
  "")           ;;
  --source)     FROM_SOURCE=1 ;;
  --uninstall)
    rm -rf "$INSTALL_DIR"
    info "Deleted $INSTALL_DIR"
    echo "Also click Remove on the Orcanos card in chrome://extensions."
    exit 0 ;;
  -h|--help)    sed -n '2,/^# ---*$/p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *)            die "Unknown option: $1 (see --help)" ;;
esac

[[ "$(uname)" == "Darwin" ]] || die "install.sh is for macOS"
[[ -d "/Applications/$CHROME_APP.app" ]] || die "Google Chrome not found in /Applications"
[[ -f "$EXT_DIR/manifest.json" ]] || die "Extension not found at $EXT_DIR"

VERSION="$(grep -m1 '"version"' "$EXT_DIR/manifest.json" | sed -E 's/.*"([0-9.]+)".*/\1/')"
ZIP="$DIST_DIR/orcanos-gmail-$VERSION.zip"

FIRST_INSTALL=1
[[ -f "$INSTALL_DIR/manifest.json" ]] && FIRST_INSTALL=0

# Stage into a temp folder, then swap - never leave a half-copied extension.
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

if [[ $FROM_SOURCE -eq 0 && -f "$ZIP" ]]; then
  info "Installing v$VERSION from $ZIP"
  unzip -q "$ZIP" -d "$STAGE/ext"
else
  info "Installing v$VERSION from $EXT_DIR"
  mkdir -p "$STAGE/ext"
  rsync -a \
    --exclude 'package.json' --exclude 'package-lock.json' --exclude 'jsconfig.json' \
    --exclude '.DS_Store' --exclude 'node_modules' --exclude '*.map' \
    --exclude '*.pem' --exclude '*.crx' --exclude '*.zip' \
    "$EXT_DIR/" "$STAGE/ext/"
fi
[[ -f "$STAGE/ext/manifest.json" ]] || die "Build has no manifest.json"

mkdir -p "$(dirname "$INSTALL_DIR")"
rm -rf "$INSTALL_DIR"
mv "$STAGE/ext" "$INSTALL_DIR"
info "Installed to $INSTALL_DIR"

if [[ $FIRST_INSTALL -eq 1 ]]; then
  printf '%s' "$INSTALL_DIR" | pbcopy
  open -a "$CHROME_APP" "chrome://extensions/"
  open -R "$INSTALL_DIR/manifest.json"
  cat <<EOF

First install - one-time steps in the chrome://extensions tab that just opened:
  1. Turn on "Developer mode" (top-right switch)
  2. Click "Load unpacked"
  3. Press Cmd+Shift+G, Cmd+V (the folder path is on your clipboard), Enter, then "Select"
     $INSTALL_DIR
  4. Open Gmail (or refresh it) - the Orcanos panel appears on the right.
     Toolbar icon toggles it; pin it via the puzzle-piece menu.
EOF
else
  open -a "$CHROME_APP" "chrome://extensions/"
  cat <<EOF

Updated to v$VERSION. To apply it in Chrome:
  1. Click the reload icon (circular arrow) on the Orcanos card in chrome://extensions
  2. Refresh your Gmail tabs (Cmd+R)
EOF
fi
