# Agentic Workflow Kit

A drop-in, multi-harness starter kit for **AI-agent-driven software engineering** where agents own 100% of coding, documentation, and Git operations while humans steer decisions, pick visual directions, and approve merges to `main`.

Works from **one single source of truth** across:
- **Google Antigravity (`agy`)**
- **Claude Code**
- **OpenAI Codex**

---

## Core Architecture

1. **Progressive Disclosure (ICM + Karpathy LLM Wiki + OKF v0.2)**
   - `AGENTS.md` (L0) → `docs/CONTEXT.md` + `docs/wiki/index.md` (L1) → `.agents/skills/*/SKILL.md` (L2) → targeted references & bounded code slices (L3–L4).
   - Immutable `docs/raw/` inputs compile into interlinked `docs/wiki/` pages with OKF v0.2 freshness metadata (`type`, `status`, `sources`, `verified`, `stale_after`).
2. **Multi-Harness Single Source of Truth**
   - **Instructions:** `AGENTS.md` (canonical) + 1-line `CLAUDE.md` (`@AGENTS.md`).
   - **Skills:** `.agents/skills/<name>/SKILL.md` (canonical, read natively by Antigravity & Codex) + `.claude/skills -> ../.agents/skills` symlink (read natively by Claude Code).
   - **Lifecycle Hooks:** One shared zero-dependency Node.js engine (`.agents/hooks/pre_tool_use.mjs` + `context_watchdog.mjs` — works identically on macOS, Linux, and Windows) adapted via thin configs:
     - Antigravity: `.agents/hooks.json`
     - Claude Code: `.claude/settings.json` (matches both `Bash` and Windows `PowerShell`)
     - Codex: `.codex/hooks.json` (with `commandWindows`) & `.codex/config.toml`
3. **Ponytail Full Code Discipline + Fresh Adversarial Review**
   - 6-rung minimalism ladder, read-first scope tracing, mandatory tests for non-trivial logic, `shortcut:` debt ledger harvesting, and 3–5 rounds of fresh-context AI PR review before human sign-off.
4. **Autonomous Git + Free GitHub Defense-in-Depth**
   - Trunk-based short-lived branches + isolated `git worktree` per task + squash merge.
   - Human holds the final merge gate on `main`.
   - **GitHub Free account note:** GitHub Free includes server-side Branch Protection / Rulesets on **public** repos, while **private** repos on Free do not. This kit enforces 3 local+CI layers that work identically on **Free private repos**:
     1. Harness `PreToolUse` hooks (block force-push, direct push to `main`, `gh pr merge` on `main`, unmerged branch deletion, secret values).
     2. Local Git hooks (`.githooks/pre-commit`, `.githooks/pre-push`).
     3. GitHub Actions CI (`.github/workflows/ci-guardrails.yml` — runs on both `ubuntu-latest` and `windows-latest`).
5. **Context Hygiene & RTK Compression**
   - Transparent CLI output compression via **[RTK (Rust Token Killer)](https://github.com/rtk-ai/rtk)** inside our unified `PreToolUse` hook (works in Antigravity via `overwrite.CommandLine`, and in Claude Code & Codex via `updatedInput.command`), with automatic fallback to `node scripts/run-quiet.mjs`.
6. **Harness-Agnostic Offline Rich HTML UX**
   - Shareable, zero-CDN offline HTML templates for **Role-Based Exploratory Interviews** (with JSON/Markdown export + built-in multi-role conflict merger) and **Interactive UI Option Pickers** (2–4 live variants, responsive toggle, mix-and-match decision export).

---

## Quick Start (macOS, Linux & Windows)

### Option A — Use as a GitHub Template Repo
Enable **Settings → Template repository** on this repo, then click **Use this template** for every new project.

### Option B — Copy Into an Existing Repo
```bash
# macOS / Linux / Git Bash (from inside your target repo):
rsync -a --exclude='.git' /path/to/agentic-workflow-kit/ ./
```

### Bootstrap Toolchain, Hooks, Symlinks/Junctions & RTK

**macOS / Linux / Git Bash:**
```bash
./scripts/init-workflow.sh                 # Verify tools, symlink, .githooks, run doctor
./scripts/init-workflow.sh --install-rtk   # Also install RTK (Homebrew or official script)
./scripts/init-workflow.sh --global        # Optional: link skills globally for agy/Claude/Codex
```

**Windows (PowerShell — NO Admin or Developer Mode required):**
```powershell
.\scripts\init-workflow.ps1                # Creates admin-free NTFS Junction for .claude\skills + runs doctor
.\scripts\init-workflow.ps1 -InstallRtk    # Also installs RTK via winget
.\scripts\init-workflow.ps1 -Global        # Optional: links skills globally via NTFS Junctions
```

> **Windows Note:** Git on Windows checks out `.claude/skills` as a plain text file unless Developer Mode + `core.symlinks=true` is set. Running `.\scripts\init-workflow.ps1` automatically replaces that stub with an admin-free **NTFS Directory Junction** (and marks it `skip-worktree` so `git status` stays clean). `node scripts/worktree.mjs new` also auto-repairs new worktrees on Windows.
> **Codex users:** On first launch in a newly cloned repo, run `/hooks` in Codex and trust `.codex/hooks.json` so PreToolUse guardrails and RTK rewriting become active.

---

## Included Skills (`.agents/skills/`)

| Skill | Purpose |
| :--- | :--- |
| `workflow-bootstrap` | Onboard a new/existing repo, fill project wiki basics, run `init-workflow.sh` / `.ps1` |
| `exploratory-interview` | Generate offline role-based HTML interviews; ingest & merge team JSON exports |
| `ui-option-picker` | Generate offline multi-variant interactive UI boards; record choices in `design-system.md` |
| `wiki-maintainer` | Ingest `docs/raw/` sources, query via `index.md`, sync on PRs, run `/wiki-lint` |
| `ponytail-coder` | Apply Ponytail Full minimalism ladder, read-first scope tracing, tests, `shortcut:` markers |
| `git-autopilot` | Worktree branching, Conventional Commits, quiet pre-push checks, PR creation, safe cleanup |
| `pr-reviewer` | Independent fresh-context reviewer auditing touched code (max 3–5 rounds) |
| `context-hygiene` | Thin orchestrator delegation, search funnel, quiet wrappers, RTK & context-flush protocol |
