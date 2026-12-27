---
name: workflow-bootstrap
description: >-
  Bootstrap a new or existing software repository with the ICM + LLM Wiki docs
  structure, multi-harness SSoT configs (Antigravity, Claude Code, Codex),
  RTK/quiet tooling, and GitHub Free guardrails. Use when initializing a new
  project or onboarding an existing repo to this workflow. Do not use for
  routine feature coding, bug fixes, or PR reviews.
license: MIT
compatibility: Antigravity (agy), Claude Code, OpenAI Codex
---

# Workflow Bootstrap

Configure the factory once so every subsequent agent session runs with progressive disclosure, deterministic guardrails, and zero harness drift.

## Inputs
| Source | Path | Why |
| :--- | :--- | :--- |
| Root Router | `AGENTS.md` | Verify L0 posture & routing |
| Docs Router | `docs/CONTEXT.md` | Verify L1 load/exclusion tables |
| Init Script | `scripts/init-workflow.sh` / `.ps1` | Install/verify tools, symlinks/junctions, and hooks |

## Process

1. **Run Toolchain & Guardrail Setup**
   - Execute `./scripts/init-workflow.sh` (macOS/Linux/Git Bash) or `.\scripts\init-workflow.ps1` (Windows PowerShell) — add `--install-rtk` / `-InstallRtk` if the user approves installing RTK.
   - Verify exit code `0` from `node scripts/doctor.mjs`.
   - Remind **Codex** users to run `/hooks` and trust `.codex/hooks.json` once per clone.

2. **Configure GitHub Free Guardrails**
   - Detect repository visibility via `gh repo view --json isPrivate` (if a remote exists).
   - **Public repo on GitHub Free:** offer to apply a `main` branch ruleset requiring PRs and passing CI checks.
   - **Private repo on GitHub Free:** confirm server-side rulesets are unavailable on Free private repos and verify all 3 Free-tier layers are active:
     1. Harness `PreToolUse` hooks (`.agents/hooks/pre_tool_use.mjs`)
     2. Local Git hooks (`git config core.hooksPath` == `.githooks`)
     3. GitHub Actions CI (`.github/workflows/ci-guardrails.yml`)

3. **Initialize Project Wiki Skeleton**
   - If `docs/wiki/architecture/overview.md` still has placeholder markers, trigger the `exploratory-interview` skill (Discovery mode) so humans/stakeholders define product goals, personas, stack, and deployment targets before code is written.
   - Populate `docs/wiki/testing-strategy.md` with the exact quiet test/lint/typecheck commands for the chosen stack (TypeScript/React, Python/FastAPI, etc.).
   - Populate `docs/wiki/deployment/inventory.md` with planned hosting services and required secret **names/vaults/owners only** (never values).

4. **Record Initial Baseline**
   - Append a bootstrap entry to `docs/wiki/log.md` (`## [YYYY-MM-DD] bootstrap | Initialized agentic workflow`).
   - Run `./scripts/wiki-lint.sh` and confirm 0 errors.

## Outputs
- Verified multi-harness environment (`doctor.sh` green).
- Tailored `docs/wiki/testing-strategy.md`, `docs/wiki/deployment/inventory.md`, and `docs/wiki/todo.md`.

## Completion Audit
- [ ] `.claude/skills` resolves to `../.agents/skills`.
- [ ] `CLAUDE.md` contains `@AGENTS.md`.
- [ ] `git config core.hooksPath` equals `.githooks`.
- [ ] `./scripts/doctor.sh` and `./scripts/wiki-lint.sh` exit `0`.
