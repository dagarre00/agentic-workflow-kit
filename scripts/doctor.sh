#!/usr/bin/env bash
set -euo pipefail

# Self-test & verification suite for the Agentic Workflow Kit.
# Validates multi-harness SSoT configs, symlinks, SKILL.md frontmatter,
# PreToolUse guardrails across Antigravity / Claude Code / Codex payloads,
# Context Watchdog debouncing, and wiki-lint.sh.

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
exec python3 - "$REPO_ROOT" <<'PY'
import json
import os
import subprocess
import sys
import tomllib
from pathlib import Path

root = Path(sys.argv[1])
failures: list[str] = []

def check(cond: bool, msg: str) -> None:
    if cond:
        print(f"  [PASS] {msg}")
    else:
        print(f"  [FAIL] {msg}", file=sys.stderr)
        failures.append(msg)

print("==> 1. Checking Single Source of Truth & Multi-Harness Configs")
check((root / "AGENTS.md").is_file(), "AGENTS.md exists")
claude_md = root / "CLAUDE.md"
check(claude_md.is_file() and claude_md.read_text(encoding="utf-8").strip() == "@AGENTS.md", "CLAUDE.md imports @AGENTS.md")

claude_skills = root / ".claude" / "skills"
check(claude_skills.is_symlink() and os.readlink(claude_skills) == "../.agents/skills", ".claude/skills symlinks to ../.agents/skills")

for jpath in [".agents/hooks.json", ".claude/settings.json", ".codex/hooks.json"]:
    try:
        json.loads((root / jpath).read_text(encoding="utf-8"))
        check(True, f"{jpath} is valid JSON")
    except Exception as e:
        check(False, f"{jpath} valid JSON ({e})")

try:
    tomllib.loads((root / ".codex/config.toml").read_text(encoding="utf-8"))
    check(True, ".codex/config.toml is valid TOML")
except Exception as e:
    check(False, f".codex/config.toml valid TOML ({e})")

print("==> 2. Validating Canonical SKILL.md Frontmatter (Agent Skills Standard)")
ALLOWED_KEYS = {"name", "description", "license", "compatibility", "metadata", "allowed-tools"}
skill_dirs = sorted(p for p in (root / ".agents/skills").iterdir() if p.is_dir())
check(len(skill_dirs) >= 8, f"Found {len(skill_dirs)} canonical skills under .agents/skills/")
for sdir in skill_dirs:
    sm = sdir / "SKILL.md"
    if not sm.is_file():
        check(False, f"{sdir.name}/SKILL.md missing")
        continue
    txt = sm.read_text(encoding="utf-8")
    lines = txt.splitlines()
    end = txt.find("\n---\n", 4)
    fm_block = txt[4:end] if txt.startswith("---\n") and end != -1 else ""
    keys = {line.split(":", 1)[0].strip() for line in fm_block.splitlines() if ":" in line and not line.startswith(" ")}
    bad_keys = keys - ALLOWED_KEYS
    name_ok = f"name: {sdir.name}" in fm_block
    check(bool(fm_block) and name_ok and not bad_keys and len(lines) <= 500, f"skill '{sdir.name}' portable frontmatter & <=500 lines ({len(lines)}L)")

print("==> 3. Testing Unified PreToolUse Hook Across All 3 Harnesses")
hook = str(root / ".agents/hooks/pre_tool_use.py")

def run_hook(payload: dict) -> dict | None:
    res = subprocess.run([sys.executable, hook], input=json.dumps(payload), capture_output=True, text=True, check=True)
    out = res.stdout.strip()
    return json.loads(out) if out else None

# Antigravity tests
agy_force = run_hook({"toolCall": {"name": "run_command", "args": {"CommandLine": "git push --force origin main"}}, "cwd": str(root)})
check(agy_force and agy_force.get("decision") == "deny", "Antigravity: blocks git push --force origin main")

agy_merge = run_hook({"toolCall": {"name": "run_command", "args": {"CommandLine": "gh pr merge 42 --squash"}}, "cwd": str(root)})
check(agy_merge and agy_merge.get("decision") == "deny", "Antigravity: blocks agent gh pr merge (human merge gate)")

fake_secret = "OPENAI_API_KEY=" + "sk-" + ("a" * 28)
agy_secret = run_hook({"toolCall": {"name": "write_to_file", "args": {"TargetFile": str(root / "docs/wiki/deployment/inventory.md"), "CodeContent": fake_secret}}, "cwd": str(root)})
check(agy_secret and agy_secret.get("decision") == "deny", "Antigravity: blocks raw secret value in deployment/inventory.md")

agy_read = run_hook({"toolCall": {"name": "view_file", "args": {"AbsolutePath": str(root / "node_modules/react/index.js")}}, "cwd": str(root)})
check(agy_read and agy_read.get("decision") == "deny", "Antigravity: blocks noisy node_modules read")

agy_ok = run_hook({"toolCall": {"name": "run_command", "args": {"CommandLine": "git status"}}, "cwd": str(root)})
check(agy_ok and agy_ok.get("decision") == "allow", "Antigravity: allows benign git status")

# Claude Code / Codex tests
cc_force = run_hook({"tool_name": "Bash", "tool_input": {"command": "git push -f origin main"}, "cwd": str(root)})
check(cc_force and cc_force["hookSpecificOutput"]["permissionDecision"] == "deny", "Claude/Codex: blocks git push -f origin main")

cc_merge = run_hook({"tool_name": "Bash", "tool_input": {"command": "gh pr merge 99"}, "cwd": str(root)})
check(cc_merge and cc_merge["hookSpecificOutput"]["permissionDecision"] == "deny", "Claude/Codex: blocks agent gh pr merge")

cc_lock = run_hook({"tool_name": "Read", "tool_input": {"file_path": str(root / "package-lock.json")}, "cwd": str(root)})
check(cc_lock and cc_lock["hookSpecificOutput"]["permissionDecision"] == "deny", "Claude/Codex: blocks package-lock.json read")

cc_env = run_hook({"tool_name": "Write", "tool_input": {"file_path": str(root / ".env.production"), "content": "FOO=bar"}, "cwd": str(root)})
check(cc_env and cc_env["hookSpecificOutput"]["permissionDecision"] == "deny", "Claude/Codex: blocks writing .env.production")

# RTK transparent rewrite contract tests (using isolated stub binary in tempdir)
import tempfile
with tempfile.TemporaryDirectory() as td:
    stub = Path(td) / "rtk"
    stub.write_text("#!/usr/bin/env sh\nif [ \"$1\" = \"rewrite\" ] && [ \"$2\" = \"--\" ]; then echo \"rtk $3\"; exit 0; fi\nexit 1\n", encoding="utf-8")
    stub.chmod(0o755)
    env = dict(os.environ, PATH=f"{td}:{os.environ.get('PATH', '')}")
    env.pop("RTK_DISABLED", None)
    agy_rtk = json.loads(subprocess.run(
        [sys.executable, hook],
        input=json.dumps({"toolCall": {"name": "run_command", "args": {"CommandLine": "git status"}}, "cwd": str(root)}),
        capture_output=True, text=True, env=env, check=True,
    ).stdout)
    check(agy_rtk.get("overwrite", {}).get("CommandLine") == "rtk git status", "Antigravity: rewrites command via overwrite.CommandLine when rtk present")

    cc_rtk = json.loads(subprocess.run(
        [sys.executable, hook],
        input=json.dumps({"tool_name": "Bash", "tool_input": {"command": "git status"}, "cwd": str(root)}),
        capture_output=True, text=True, env=env, check=True,
    ).stdout)
    check(cc_rtk["hookSpecificOutput"]["updatedInput"]["command"] == "rtk git status", "Claude/Codex: rewrites command via updatedInput.command when rtk present")

print("==> 4. Testing Context Watchdog Hook")
wd = str(root / ".agents/hooks/context_watchdog.py")
wd_res = subprocess.run(
    [sys.executable, wd],
    input=json.dumps({"hookEventName": "PreInvocation", "conversationId": "doctor-test", "invocationNum": 0, "initialNumSteps": 45, "cwd": str(root)}),
    capture_output=True, text=True, check=True,
)
wd_json = json.loads(wd_res.stdout)
check(len(wd_json.get("injectSteps", [])) == 1, "Watchdog: injects milestone reminder once at step 45 (invocationNum=0)")
wd_res2 = subprocess.run(
    [sys.executable, wd],
    input=json.dumps({"hookEventName": "PreInvocation", "conversationId": "doctor-test", "invocationNum": 0, "initialNumSteps": 46, "cwd": str(root)}),
    capture_output=True, text=True, check=True,
)
check(len(json.loads(wd_res2.stdout).get("injectSteps", [])) == 0, "Watchdog: debounces repeat reminders within same bucket")
# Clean doctor test state
state_file = root / ".tmp" / "watchdog_state.json"
if state_file.exists():
    state_file.unlink()

print("==> 5. Running Deterministic Wiki Linter")
lint = subprocess.run([str(root / "scripts/wiki-lint.sh")], capture_output=True, text=True)
if lint.stdout.strip():
    print("  " + lint.stdout.strip())
if lint.stderr.strip():
    print("  " + lint.stderr.strip(), file=sys.stderr)
check(lint.returncode == 0, "wiki-lint.sh exited 0")

if failures:
    print(f"\nDOCTOR FAILED: {len(failures)} check(s) failed.", file=sys.stderr)
    sys.exit(1)
print("\nALL CHECKS PASSED — Multi-harness SSoT, guardrails, and ICM-Wiki are healthy.")
PY
