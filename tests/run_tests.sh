#!/usr/bin/env bash
# Run the extension test suite (creates tests/.venv with pytest on first run).
# Any arguments are passed to pytest, e.g.  ./tests/run_tests.sh -k HardRules
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
if [[ ! -x "$DIR/.venv/bin/python" ]]; then
  python3 -m venv "$DIR/.venv"
  "$DIR/.venv/bin/pip" install -q -r "$DIR/requirements.txt"
fi
"$DIR/.venv/bin/python" "$DIR/run_tests.py" "$@"
