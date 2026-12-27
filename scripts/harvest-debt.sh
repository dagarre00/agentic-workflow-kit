#!/usr/bin/env bash
set -euo pipefail

# Harvests Ponytail `shortcut: <limit>, <when to upgrade>` markers across the repo
# and updates docs/wiki/debt-ledger.md cleanly.

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
exec python3 - "$REPO_ROOT" <<'PY'
import datetime
import re
import subprocess
import sys
from pathlib import Path

root = Path(sys.argv[1])
ledger = root / "docs" / "wiki" / "debt-ledger.md"
if not ledger.exists():
    print("ERROR: docs/wiki/debt-ledger.md not found.", file=sys.stderr)
    sys.exit(1)

SHORTCUT_RE = re.compile(r"(?://|#|/\*|--)\s*shortcut:\s*(.+)")
SKIP_DIRS = {".git", ".tmp", ".worktrees", "node_modules", ".venv", "dist", "build", ".next", "target", "docs", ".agents"}

rows: list[tuple[str, int, str]] = []
for path in sorted(root.rglob("*")):
    if not path.is_file():
        continue
    if any(part in SKIP_DIRS for part in path.relative_to(root).parts):
        continue
    if path.name == "harvest-debt.sh":
        continue
    try:
        text = path.read_text(encoding="utf-8")
    except Exception:
        continue
    for lineno, line in enumerate(text.splitlines(), start=1):
        m = SHORTCUT_RE.search(line)
        if m:
            note = m.group(1).strip().rstrip("*/").strip().replace("|", "\\|")
            rows.append((path.relative_to(root).as_posix(), lineno, note))

table_lines = [
    "<!-- HARVEST:START -->",
    "| File | Line | Shortcut & Upgrade Trigger |",
    "| :--- | :--- | :--- |",
]
if rows:
    for f, ln, note in rows:
        table_lines.append(f"| `{f}` | L{ln} | {note} |")
else:
    table_lines.append("| *(None recorded yet)* | — | — |")
table_lines.append("<!-- HARVEST:END -->")

content = ledger.read_text(encoding="utf-8")
updated = re.sub(
    r"<!-- HARVEST:START -->.*?<!-- HARVEST:END -->",
    "\n".join(table_lines),
    content,
    flags=re.S,
)
today = datetime.date.today().isoformat()
updated = re.sub(r"^verified:\s*\S+", f"verified: {today}", updated, flags=re.M)
ledger.write_text(updated, encoding="utf-8")
print(f"[ok] Harvested {len(rows)} shortcut: marker(s) into docs/wiki/debt-ledger.md")
PY
