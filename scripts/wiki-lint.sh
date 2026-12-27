#!/usr/bin/env bash
set -euo pipefail

# Deterministic ICM + LLM Wiki (OKF v0.2) Linter.
# Checks:
#  1. OKF v0.2 frontmatter keys (type, status, verified, stale_after) on every docs/wiki/**/*.md
#  2. Every wiki page is cataloged in docs/wiki/index.md (no orphan pages)
#  3. Zero broken relative Markdown links inside docs/
#  4. Expired stale_after freshness dates (reported as warnings)
#  5. Zero secret values in docs/wiki/deployment/inventory.md (hard error)
#  6. ICM size hygiene (docs/CONTEXT.md <= 80 lines)

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
exec python3 - "$REPO_ROOT" <<'PY'
import datetime
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
docs_dir = root / "docs"
wiki_dir = docs_dir / "wiki"
index_file = wiki_dir / "index.md"
context_file = docs_dir / "CONTEXT.md"
inventory_file = wiki_dir / "deployment" / "inventory.md"

errors: list[str] = []
warnings: list[str] = []

if not wiki_dir.is_dir():
    print("ERROR: docs/wiki/ directory not found.", file=sys.stderr)
    sys.exit(1)

if context_file.exists():
    ctx_lines = len(context_file.read_text(encoding="utf-8").splitlines())
    if ctx_lines > 80:
        warnings.append(f"ICM budget: docs/CONTEXT.md has {ctx_lines} lines (target <= 80 lines).")

index_text = index_file.read_text(encoding="utf-8") if index_file.exists() else ""
if not index_file.exists():
    errors.append("Missing docs/wiki/index.md catalog.")

REQUIRED_KEYS = ("type", "status", "verified", "stale_after")
LINK_RE = re.compile(r"\[[^\]]+\]\(([^)]+)\)")
SECRET_VALUE_RE = re.compile(
    r"(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|"
    r"sk-[A-Za-z0-9]{24,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|"
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|"
    r"(?i:(?:api[_-]?key|secret|token|password|private[_-]?key)\s*[:=]\s*['\"]?[A-Za-z0-9/+_=-]{16,}['\"]?))"
)

today = datetime.date.today()

def parse_frontmatter(text: str) -> dict[str, str] | None:
    if not text.startswith("---\n"):
        return None
    end = text.find("\n---\n", 4)
    if end == -1:
        return None
    fm: dict[str, str] = {}
    for line in text[4:end].splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            fm[k.strip()] = v.strip().strip("'\"")
    return fm

wiki_files = sorted(wiki_dir.rglob("*.md"))
for md in wiki_files:
    rel_from_wiki = md.relative_to(wiki_dir).as_posix()
    rel_from_root = md.relative_to(root).as_posix()
    text = md.read_text(encoding="utf-8")

    # 1. OKF v0.2 frontmatter
    fm = parse_frontmatter(text)
    if fm is None:
        errors.append(f"{rel_from_root}: missing YAML frontmatter (OKF v0.2).")
    else:
        for key in REQUIRED_KEYS:
            if not fm.get(key):
                errors.append(f"{rel_from_root}: missing required OKF key '{key}'.")
        # 4. Staleness check
        verified_str = fm.get("verified", "")
        stale_str = fm.get("stale_after", "")
        m_days = re.match(r"^(\d+)d$", stale_str)
        if verified_str and m_days:
            try:
                vdate = datetime.date.fromisoformat(verified_str)
                age = (today - vdate).days
                limit = int(m_days.group(1))
                if age > limit:
                    warnings.append(f"{rel_from_root}: stale ({age}d old > stale_after {limit}d).")
            except ValueError:
                errors.append(f"{rel_from_root}: invalid verified date '{verified_str}' (use YYYY-MM-DD).")

    # 2. Listed in index.md
    if md != index_file:
        if f"({rel_from_wiki})" not in index_text and f"(./{rel_from_wiki})" not in index_text:
            errors.append(f"{rel_from_root}: orphan page not linked from docs/wiki/index.md.")

    # 3. Relative link validation (skip links inside fenced code blocks)
    in_code = False
    for line in text.splitlines():
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        for match in LINK_RE.finditer(line):
            target = match.group(1).strip().split("#", 1)[0]
            if not target or target.startswith(("http://", "https://", "mailto:", "file://")):
                continue
            resolved = (md.parent / target).resolve()
            if not resolved.exists():
                errors.append(f"{rel_from_root}: broken link -> '{target}'.")

    # 6. Size hygiene
    line_count = len(text.splitlines())
    if md.name != "log.md" and line_count > 250:
        warnings.append(f"{rel_from_root}: {line_count} lines (consider splitting to keep <= 200-250 lines).")

# 5. Inventory secret guard
if inventory_file.exists():
    inv_text = inventory_file.read_text(encoding="utf-8")
    if SECRET_VALUE_RE.search(inv_text):
        errors.append("docs/wiki/deployment/inventory.md: potential raw secret value detected! Store secret NAMES/vaults ONLY.")

print(f"Wiki Lint: scanned {len(wiki_files)} page(s), {len(errors)} error(s), {len(warnings)} warning(s).")
for w in warnings:
    print(f"  [WARN]  {w}")
for e in errors:
    print(f"  [ERROR] {e}", file=sys.stderr)

sys.exit(1 if errors else 0)
PY
