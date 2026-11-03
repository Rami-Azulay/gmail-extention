#!/usr/bin/env bash
# Claude Code Stop hook: run the test suite when extension/ or tests/ changed
# since the last run. On failure, exit 2 so Claude is sent back to fix it.
# Unchanged files → no run, which also stops a fail/retry loop when Claude
# hasn't touched anything since the last failure.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STAMP="$ROOT/tests/.last_run_fingerprint"

fingerprint() {
  cd "$ROOT" && find extension tests \
      -path tests/reports -prune -o -path tests/.venv -prune -o \
      -name __pycache__ -prune -o -name .pytest_cache -prune -o \
      -name .DS_Store -prune -o -name .last_run_fingerprint -prune -o \
      -type f -print \
    | LC_ALL=C sort | xargs shasum | shasum | cut -d' ' -f1
}

FP="$(fingerprint)"
[[ -f "$STAMP" && "$(cat "$STAMP")" == "$FP" ]] && exit 0
echo "$FP" > "$STAMP"

OUT="$("$ROOT/tests/run_tests.sh" 2>&1)"
RC=$?
SUMMARY="$(echo "$OUT" | grep -E '^\s*=+ .*(passed|failed|error).* =+\s*$' | tail -1 | sed -E 's/^ *=+ //; s/ =+ *$//')"

if [[ $RC -eq 0 ]]; then
  jq -n --arg m "Extension tests: $SUMMARY" '{systemMessage: $m}'
  exit 0
fi

{
  echo "Extension test suite FAILED ($SUMMARY). Fix the failures below, or tell the user why they can't be fixed now."
  echo "$OUT" | sed -n '/= FAILURES =/,/short test summary/p' | grep -E '^\s+(E |tests/|_)' | grep -v 'E   assert ' | cut -c1-300 | head -40
  echo "Full report: tests/reports/latest.html"
} >&2
exit 2
