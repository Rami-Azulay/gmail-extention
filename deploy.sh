#!/usr/bin/env bash
# ---------------------------------------------------------------------------
#  Orcanos Gmail Extension - production deploy (macOS / Linux)
#
#  1. Pre-flight: git repo, branch, version read from extension/manifest.json
#  2. Runs the test suite (./tests/run_tests.sh) - aborts on any failure
#  3. Secret scan of the changes about to be committed (Anthropic keys, .pem, .env)
#  4. Builds the Chrome Web Store package  dist/orcanos-gmail-<version>.zip
#     (dev-only files stripped: package.json, jsconfig.json, .DS_Store, node_modules)
#  5. Commits everything (git add -A), tags v<version>, pushes branch + tag
#
#  A version can be released once. If tag v<version> already exists, bump the
#  version first (CLAUDE.md -> Release workflow), or use --no-release to just
#  commit + push work in progress (no tag, no zip).
#
#  Usage: ./deploy.sh                    full release of the current version
#         ./deploy.sh -m "message"       custom commit message
#         ./deploy.sh --no-release       commit + push only (tests still run)
#         ./deploy.sh --no-push          do everything locally, don't push
#         ./deploy.sh --skip-tests       skip the test suite (not recommended)
#         ./deploy.sh -y                 don't ask for confirmation
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
EXT_DIR="$ROOT/extension"
DIST_DIR="$ROOT/dist"
REMOTE="origin"
MAIN_BRANCH="main"

MESSAGE=""
RELEASE=1
PUSH=1
RUN_TESTS=1
ASSUME_YES=0

die()  { echo "[ERROR] $*" >&2; exit 1; }
info() { echo "==> $*"; }
warn() { echo "[WARN] $*"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    -m|--message)  [[ $# -ge 2 ]] || die "-m needs a message"; MESSAGE="$2"; shift 2 ;;
    --no-release)  RELEASE=0; shift ;;
    --no-push)     PUSH=0; shift ;;
    --skip-tests)  RUN_TESTS=0; shift ;;
    -y|--yes)      ASSUME_YES=1; shift ;;
    -h|--help)     sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)             die "Unknown option: $1 (see --help)" ;;
  esac
done

confirm() {
  [[ $ASSUME_YES -eq 1 ]] && return 0
  read -r -p "$1 [y/N] " ans
  [[ "$ans" =~ ^[Yy]$ ]]
}

cd "$ROOT"

# --- 1. Pre-flight ---------------------------------------------------------
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "Not a git repository: $ROOT"
[[ -f "$EXT_DIR/manifest.json" ]] || die "Extension not found at $EXT_DIR"
git remote get-url "$REMOTE" >/dev/null 2>&1 || die "Git remote '$REMOTE' is not configured"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
[[ "$BRANCH" != "HEAD" ]] || die "Detached HEAD - check out a branch first"
if [[ "$BRANCH" != "$MAIN_BRANCH" ]]; then
  warn "You are on '$BRANCH', not '$MAIN_BRANCH'."
  confirm "Continue deploying from '$BRANCH'?" || die "Aborted"
fi

VERSION="$(grep -m1 '"version"' "$EXT_DIR/manifest.json" | sed -E 's/.*"([0-9.]+)".*/\1/')"
[[ "$VERSION" =~ ^[0-9]+(\.[0-9]+){0,3}$ ]] || die "Could not read a valid version from manifest.json (got '$VERSION')"
TAG="v$VERSION"
info "Orcanos Gmail extension $TAG  (branch: $BRANCH)"

if [[ $RELEASE -eq 1 ]] && git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  die "Tag $TAG already exists - this version was already released.
        Bump the version (CLAUDE.md -> Release workflow) or run with --no-release."
fi

# --- 2. Tests --------------------------------------------------------------
if [[ $RUN_TESTS -eq 1 ]]; then
  info "Running test suite..."
  "$ROOT/tests/run_tests.sh" || die "Tests failed - fix them before deploying (report: tests/reports/latest.html)"
else
  warn "Skipping tests (--skip-tests)"
fi

# --- 3. Secret scan --------------------------------------------------------
info "Scanning changes for secrets..."
git add -A
STAGED="$(git diff --cached --name-only)"
if [[ -n "$STAGED" ]]; then
  BAD_FILES="$(echo "$STAGED" | grep -Ei '(\.pem|\.key|\.crx|(^|/)\.env(\..*)?)$' || true)"
  [[ -z "$BAD_FILES" ]] || { git reset -q; die "Refusing to commit sensitive files:
$BAD_FILES"; }
  if git diff --cached -U0 | grep -E '^\+' | grep -Eq 'sk-ant-[A-Za-z0-9_-]{20,}'; then
    git reset -q
    die "An Anthropic API key (sk-ant-...) appears in the changes - remove it before deploying"
  fi
fi

# --- 4. Production package -------------------------------------------------
ZIP=""
if [[ $RELEASE -eq 1 ]]; then
  mkdir -p "$DIST_DIR"
  ZIP="$DIST_DIR/orcanos-gmail-$VERSION.zip"
  rm -f "$ZIP"
  info "Building $ZIP ..."
  ( cd "$EXT_DIR" && zip -qr -X "$ZIP" . \
      -x 'package.json' 'package-lock.json' 'jsconfig.json' \
         '*.DS_Store' 'node_modules/*' '*.map' '*.pem' '*.crx' '*.zip' )
  unzip -l "$ZIP" | awk '{print $4}' | grep -qx 'manifest.json' || die "manifest.json missing from zip root"
  ZIP_VER="$(unzip -p "$ZIP" manifest.json | grep -m1 '"version"' | sed -E 's/.*"([0-9.]+)".*/\1/')"
  [[ "$ZIP_VER" == "$VERSION" ]] || die "Zip manifest version ($ZIP_VER) != $VERSION"
  echo "    $(unzip -l "$ZIP" | tail -1 | awk '{print $2}') files, $(du -h "$ZIP" | cut -f1 | tr -d ' ')"
fi

# --- 5. Commit, tag, push --------------------------------------------------
echo
git status --short
echo
if [[ -z "$MESSAGE" ]]; then
  if [[ $RELEASE -eq 1 ]]; then MESSAGE="Release $TAG"; else MESSAGE="WIP $TAG"; fi
fi
SUMMARY="commit \"$MESSAGE\""
[[ $RELEASE -eq 1 ]] && SUMMARY="$SUMMARY, tag $TAG"
[[ $PUSH -eq 1 ]] && SUMMARY="$SUMMARY, push to $REMOTE/$BRANCH"
confirm "Proceed: $SUMMARY?" || { git reset -q; die "Aborted (nothing committed)"; }

if git diff --cached --quiet; then
  info "Nothing new to commit - working tree is clean"
else
  git commit -q -m "$MESSAGE"
  info "Committed $(git rev-parse --short HEAD): $MESSAGE"
fi

if [[ $RELEASE -eq 1 ]]; then
  git tag -a "$TAG" -m "Orcanos Gmail extension $TAG"
  info "Tagged $TAG"
fi

if [[ $PUSH -eq 1 ]]; then
  info "Pushing to $REMOTE/$BRANCH ..."
  git push -u "$REMOTE" "$BRANCH"
  [[ $RELEASE -eq 1 ]] && git push "$REMOTE" "$TAG"
else
  LATER="git push -u $REMOTE $BRANCH"
  [[ $RELEASE -eq 1 ]] && LATER="$LATER && git push $REMOTE $TAG"
  warn "Not pushed (--no-push). Later: $LATER"
fi

echo
info "Done."
if [[ -n "$ZIP" ]]; then
  cat <<EOF

Production package: $ZIP
Next: upload it in the Chrome Web Store developer dashboard
      https://chrome.google.com/webstore/devconsole  -> Orcanos -> Package -> Upload new package
EOF
fi
