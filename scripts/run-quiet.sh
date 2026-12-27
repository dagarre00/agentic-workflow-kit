#!/usr/bin/env bash
set -euo pipefail

# Zero-dependency quiet command wrapper to prevent agent context pollution.
# Usage: ./scripts/run-quiet.sh <label> -- <command...>
#
# Full stdout+stderr goes to .tmp/logs/<label>-<timestamp>.log.
# On success (exit 0): prints 1 compact line (~15 tokens).
# On failure (non-zero): prints exit code + tail of log (max 40 lines) + log path.

if [ "$#" -lt 3 ] || [ "$2" != "--" ]; then
  echo "Usage: $0 <label> -- <command...>" >&2
  exit 2
fi

LABEL="$1"
shift 2

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
LOG_DIR="$REPO_ROOT/.tmp/logs"
mkdir -p "$LOG_DIR"

SAFE_LABEL="$(printf '%s' "$LABEL" | tr -cs 'A-Za-z0-9._-' '-')"
TS="$(date -u +%Y%m%d-%H%M%S)"
LOG_FILE="$LOG_DIR/${SAFE_LABEL}-${TS}.log"

START_SEC="$(date +%s)"
set +e
"$@" >"$LOG_FILE" 2>&1
STATUS=$?
set -e
END_SEC="$(date +%s)"
ELAPSED="$((END_SEC - START_SEC))"
LINES="$(wc -l < "$LOG_FILE" | tr -d ' ')"

if [ "$STATUS" -eq 0 ]; then
  echo "[PASS] ${LABEL} (${ELAPSED}s, ${LINES} lines logged -> ${LOG_FILE#$REPO_ROOT/})"
  exit 0
fi

echo "[FAIL] ${LABEL} (exit ${STATUS}, ${ELAPSED}s, ${LINES} lines -> ${LOG_FILE#$REPO_ROOT/})"
echo "--- Last 40 lines ---"
tail -n 40 "$LOG_FILE"
exit "$STATUS"
