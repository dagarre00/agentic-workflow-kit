#!/usr/bin/env python3
"""
Unified PreToolUse Hook — Single Source of Truth for Antigravity (agy), Claude Code, and Codex.

Responsibilities (in strict order):
  1. Git safety guardrails (protect main/master, human merge gate, safe branch deletion).
  2. Secret & deployment/inventory.md zero-secret enforcement.
  3. Context-pollution read guardrails (block noisy vendored/build/lockfile dumps).
  4. Transparent RTK (Rust Token Killer) command rewriting when `rtk` is installed.

Zero external dependencies (Python 3 stdlib only). Fails open on unexpected runtime
errors so a broken hook never deadlocks local work; emits explicit `deny` decisions
with exit code 0 when a guardrail triggers.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

PROTECTED_BRANCHES = {"main", "master"}

NOISY_READ_SEGMENTS = (
    "/node_modules/",
    "/.venv/",
    "/venv/",
    "/dist/",
    "/build/",
    "/.next/",
    "/target/",
    "/__pycache__/",
    "/.tmp/logs/",
)

NOISY_READ_FILENAMES = {
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "Cargo.lock",
    "poetry.lock",
    "bun.lockb",
}

SECRET_PATTERNS = [
    (re.compile(r"ghp_[A-Za-z0-9]{20,}"), "GitHub personal access token"),
    (re.compile(r"github_pat_[A-Za-z0-9_]{20,}"), "GitHub fine-grained PAT"),
    (re.compile(r"sk-ant-[A-Za-z0-9_-]{20,}"), "Anthropic API key"),
    (re.compile(r"sk-[A-Za-z0-9]{24,}"), "API secret key (sk-...)"),
    (re.compile(r"AKIA[0-9A-Z]{16}"), "AWS access key ID"),
    (re.compile(r"AIza[0-9A-Za-z_-]{35}"), "Google API key"),
    (re.compile(r"xox[baprs]-[A-Za-z0-9-]{10,}"), "Slack token"),
    (re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"), "Private key block"),
]

# Extra-strict key=value detection specifically for deployment/inventory.md
INVENTORY_VALUE_PATTERN = re.compile(
    r"(?i)(api[_-]?key|secret|token|password|private[_-]?key)\s*[:=]\s*['\"]?[A-Za-z0-9/+_=-]{16,}['\"]?"
)


def detect_harness(payload: dict[str, Any]) -> str:
    if "toolCall" in payload:
        return "antigravity"
    return "claude_codex"


def emit_allow(harness: str, tool_input: dict[str, Any] | None = None, rewritten_cmd: str | None = None) -> None:
    if harness == "antigravity":
        if rewritten_cmd:
            out = {
                "decision": "allow",
                "reason": "Rewritten by rtk for token optimization.",
                "overwrite": {"CommandLine": rewritten_cmd},
            }
        else:
            out = {"decision": "allow"}
        sys.stdout.write(json.dumps(out))
        return

    # Claude Code & Codex share the same PreToolUse hookSpecificOutput schema.
    if rewritten_cmd:
        updated = dict(tool_input or {})
        updated["command"] = rewritten_cmd
        out = {
            "hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": "allow",
                "permissionDecisionReason": "RTK token optimization",
                "updatedInput": updated,
            }
        }
        sys.stdout.write(json.dumps(out))
    # No rewrite on Claude Code / Codex: empty stdout + exit 0 means pass through.


def emit_deny(harness: str, reason: str) -> None:
    if harness == "antigravity":
        out = {"decision": "deny", "reason": reason}
    else:
        out = {
            "hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": "deny",
                "permissionDecisionReason": reason,
            }
        }
    sys.stdout.write(json.dumps(out))


def current_git_branch(cwd: str | None) -> str:
    try:
        res = subprocess.run(
            ["git", "symbolic-ref", "--short", "HEAD"],
            cwd=cwd or os.getcwd(),
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        return res.stdout.strip() if res.returncode == 0 else ""
    except Exception:
        return ""


def check_read_path(path_str: str) -> str | None:
    if not path_str:
        return None
    normalized = "/" + path_str.replace("\\", "/").lstrip("/")
    name = Path(normalized).name
    if name in NOISY_READ_FILENAMES or name.endswith(".min.js") or name.endswith(".min.css"):
        return (
            f"Context-hygiene guard: blocked reading noisy generated/lock file '{name}'. "
            "Use `docs/wiki/index.md`, `rg -l`, or inspect targeted manifest files instead."
        )
    for seg in NOISY_READ_SEGMENTS:
        if seg in normalized:
            return (
                f"Context-hygiene guard: blocked reading inside '{seg.strip('/')}/' to prevent context pollution. "
                "If inspecting a specific failure log, read only the tail or error summary via shell."
            )
    return None


def check_write_target_and_content(path_str: str, content: str) -> str | None:
    if path_str:
        name = Path(path_str.replace("\\", "/")).name
        if (name == ".env" or name.startswith(".env.")) and name not in {".env.example", ".env.template", ".env.sample"}:
            return f"Secret guard: refusing to write real environment secret file '{name}'. Document secret names only in docs/wiki/deployment/inventory.md."
        if name.endswith(".pem") or name.endswith(".key"):
            return f"Secret guard: refusing to write private key file '{name}'."

    if content:
        for pat, label in SECRET_PATTERNS:
            if pat.search(content):
                return f"Secret guard: detected potential {label} in file content. Never write raw secrets into repository files or docs."
        if path_str and path_str.replace("\\", "/").endswith("deployment/inventory.md"):
            if INVENTORY_VALUE_PATTERN.search(content):
                return (
                    "Secret guard: docs/wiki/deployment/inventory.md must list secret NAMES, vaults, and owners ONLY—never secret values."
                )
    return None


def split_shell_segments(cmd: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?:&&|\|\||;|\n)", cmd) if s.strip()]


def check_shell_command(cmd: str, cwd: str | None) -> str | None:
    if not cmd.strip():
        return None

    branch = current_git_branch(cwd)
    segments = split_shell_segments(cmd)

    for seg in segments:
        # Strip leading env vars like FOO=1
        cleaned = re.sub(r"^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+", "", seg).strip()
        # Allow explicit human-override escape hatches only when clearly set in command
        allow_main_commit = "ALLOW_MAIN_COMMIT=1" in seg
        allow_agent_merge = "ALLOW_AGENT_MERGE=1" in seg

        # 1. Catastrophic repo damage
        if re.search(r"\brm\s+-[^\s]*r[^\s]*f[^\s]*\s+\.git\b|\brm\s+-rf\s+/\s*$", cleaned):
            return "Git guard: blocked destructive removal of .git or root filesystem."

        # 2. Direct commit on main/master
        if re.match(r"^git\b.*\bcommit\b", cleaned) and branch in PROTECTED_BRANCHES and not allow_main_commit:
            return (
                f"Git guard: direct commits on protected branch '{branch}' are blocked. "
                "Create an isolated task branch/worktree first via `./scripts/worktree.sh new <type>/<slug>`."
            )

        # 3. Push protections (force push or direct push to main/master)
        if re.match(r"^git\b.*\bpush\b", cleaned):
            is_force = bool(re.search(r"(^|\s)(--force|-f|--force-with-lease|-[a-zA-Z]*f[a-zA-Z]*)(\s|$)", cleaned))
            targets_protected = bool(
                re.search(r"(^|\s)(\+?main|\+?master|HEAD:main|HEAD:master|refs/heads/main|refs/heads/master)(\s|$)", cleaned)
            )
            if targets_protected or branch in PROTECTED_BRANCHES:
                return (
                    "Git guard: direct or force pushes to main/master are blocked (human merge gate + GitHub Free protection). "
                    "Push a feature branch and open a PR instead."
                )
            if is_force and not re.search(r"--force-with-lease", cleaned):
                return (
                    "Git guard: raw `git push --force` / `-f` is blocked. "
                    "After rebasing your own feature branch, use `git push --force-with-lease`."
                )

        # 4. Human merge gate on main
        if re.match(r"^gh\s+pr\s+merge\b", cleaned) and not allow_agent_merge:
            return (
                "Git guard: human approval & merge gate active — agents must NOT run `gh pr merge` on main. "
                "Complete adversarial review rounds, apply label `ready-for-human`, and notify the human reviewer."
            )

        if re.match(r"^git\b.*\bmerge\b", cleaned) and branch in PROTECTED_BRANCHES and not allow_agent_merge:
            return (
                f"Git guard: merging directly into local '{branch}' is blocked. "
                "Human approves & squash-merges PRs on GitHub; agents sync via `git pull --ff-only` afterward."
            )

        # 5. Hard reset on protected branches
        if re.match(r"^git\b.*\breset\s+--hard\b", cleaned) and branch in PROTECTED_BRANCHES:
            return f"Git guard: `git reset --hard` on protected branch '{branch}' is blocked."

        # 6. Branch deletion guard
        if re.match(r"^git\b.*\bbranch\b.*\s(-D|-d|--delete)\b", cleaned):
            if re.search(r"(^|\s)(main|master)(\s|$)", cleaned):
                return "Git guard: deleting protected branch main/master is forbidden."
            if re.search(r"(^|\s)-D(\s|$)", cleaned) and "worktree.sh" not in cmd:
                return (
                    "Git guard: force-deleting branches with `git branch -D` directly is blocked to prevent lost work. "
                    "Use `./scripts/worktree.sh cleanup <branch>` so PR merge status is verified first."
                )

        # 7. Staging secret files
        if re.match(r"^git\b.*\badd\b", cleaned):
            if re.search(r"(^|\s)(\.env(\.[A-Za-z0-9_-]+)?|[^\s]+\.(pem|key))(\s|$)", cleaned):
                if not re.search(r"\.env\.(example|template|sample)\b", cleaned):
                    return "Secret guard: refusing to stage .env or private key files."

        # 8. Inline secret tokens in shell commands writing to files
        for pat, label in SECRET_PATTERNS:
            if pat.search(cleaned):
                return f"Secret guard: detected potential {label} in shell command."

    return None


def try_rtk_rewrite(cmd: str) -> str | None:
    if os.environ.get("RTK_DISABLED") == "1":
        return None
    stripped = cmd.strip()
    if not stripped or stripped.startswith("rtk "):
        return None
    # Skip our own quiet/worktree wrappers so we don't double-wrap
    if any(tok in stripped for tok in ("scripts/run-quiet.sh", "scripts/worktree.sh", "scripts/wiki-lint.sh", "scripts/doctor.sh")):
        return None
    rtk_bin = shutil.which("rtk")
    if not rtk_bin:
        return None
    try:
        res = subprocess.run(
            [rtk_bin, "rewrite", "--", stripped],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        rewritten = res.stdout.strip()
        if res.returncode in (0, 3) and rewritten and rewritten != stripped:
            return rewritten
    except Exception:
        return None
    return None


def main() -> int:
    raw = sys.stdin.read().strip()
    if not raw:
        return 0
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return 0

    harness = detect_harness(payload)
    cwd = payload.get("cwd")

    if harness == "antigravity":
        tc = payload.get("toolCall") or {}
        tool_name = str(tc.get("name", ""))
        args = tc.get("args") or {}
        if tool_name == "run_command":
            cmd = str(args.get("CommandLine", ""))
            cmd_cwd = str(args.get("Cwd") or cwd or "") or None
            reason = check_shell_command(cmd, cmd_cwd)
            if reason:
                emit_deny(harness, reason)
                return 0
            rewritten = try_rtk_rewrite(cmd)
            emit_allow(harness, rewritten_cmd=rewritten)
            return 0
        if tool_name == "view_file":
            reason = check_read_path(str(args.get("AbsolutePath", "")))
            if reason:
                emit_deny(harness, reason)
                return 0
        if tool_name in {"write_to_file", "replace_file_content", "multi_replace_file_content"}:
            target = str(args.get("TargetFile", ""))
            content = str(args.get("CodeContent") or args.get("ReplacementContent") or json.dumps(args.get("ReplacementChunks") or ""))
            reason = check_write_target_and_content(target, content)
            if reason:
                emit_deny(harness, reason)
                return 0
        emit_allow(harness)
        return 0

    # Claude Code & Codex
    tool_name = str(payload.get("tool_name", ""))
    tool_input = payload.get("tool_input") or {}
    if tool_name in {"Bash", "bash", "shell", "Shell"}:
        cmd = str(tool_input.get("command", ""))
        reason = check_shell_command(cmd, cwd)
        if reason:
            emit_deny(harness, reason)
            return 0
        rewritten = try_rtk_rewrite(cmd)
        if rewritten:
            emit_allow(harness, tool_input=tool_input, rewritten_cmd=rewritten)
        return 0

    if tool_name in {"Read", "read_file"}:
        reason = check_read_path(str(tool_input.get("file_path") or tool_input.get("path") or ""))
        if reason:
            emit_deny(harness, reason)
            return 0

    if tool_name in {"Write", "Edit", "MultiEdit", "apply_patch"}:
        target = str(tool_input.get("file_path") or tool_input.get("path") or "")
        content = str(
            tool_input.get("content")
            or tool_input.get("new_string")
            or tool_input.get("patch")
            or ""
        )
        reason = check_write_target_and_content(target, content)
        if reason:
            emit_deny(harness, reason)
            return 0

    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        # Fail open on unexpected runtime exception so tooling stays usable
        sys.exit(0)
