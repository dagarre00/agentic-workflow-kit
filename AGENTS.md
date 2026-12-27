# AGENTS.md — Root Router (ICM Layer 0)

> **Single Source of Truth** for Antigravity (`agy`), Claude Code (via `CLAUDE.md` → `@AGENTS.md`), and OpenAI Codex.
> Agents write and version **100% of the codebase**; humans review plans, HTML artifacts, and PRs, and hold the final merge gate on `main`.

## Operating Posture (Non-Negotiable)
1. **Progressive Disclosure First:** Never scan the whole repo upfront. Follow `AGENTS.md` (L0) → `docs/CONTEXT.md` & `docs/wiki/index.md` (L1) → Skill / Stage contract (L2) → targeted references & code slices (L3–L4).
2. **Thin Orchestrator:** Keep the primary conversation clean. Spawn isolated subagents for multi-file exploration, implementation inside worktrees, noisy test/fix loops, wiki linting, and adversarial PR reviews. Return compact briefs (<30 lines).
3. **Ponytail Full Discipline:** Lazy about new code, never about reading. Trace callers/tests/data risks first, take the smallest complete change on the 6-rung ladder, never cut security/validation/error-handling/a11y, leave targeted tests on non-trivial logic, and end replies with skipped checks & risks.
4. **Autonomous Git, Human Gate on `main`:** Always branch from fresh `origin/main` inside an isolated `git worktree`. Never commit directly to `main`, never force-push protected branches, never merge into `main` (human approves & merges), and never delete a branch before `gh` confirms its PR is merged.
5. **Zero Secrets in Repo or Wiki:** `docs/wiki/deployment/inventory.md` lists service endpoints and secret **names / vaults / owners only**—never secret values.

## Routing Table (Load Only What Matches)

| Task / Trigger | Canonical Skill (`.agents/skills/`) | Primary Docs to Open First |
| :--- | :--- | :--- |
| Bootstrap new project / install tools | `workflow-bootstrap` | `docs/CONTEXT.md` |
| Define requirements / stakeholder alignment | `exploratory-interview` | `docs/raw/interviews/`, `docs/wiki/index.md` |
| UI/UX design choices or visual refactors | `ui-option-picker` | `docs/wiki/design-system.md` |
| Read, ingest, update, or lint project docs | `wiki-maintainer` | `docs/CONTEXT.md`, `docs/wiki/index.md` |
| Write, fix, or refactor code | `ponytail-coder` | `docs/wiki/architecture/overview.md`, `docs/wiki/testing-strategy.md` |
| Branches, worktrees, commits, PRs, cleanup | `git-autopilot` | `docs/wiki/todo.md` |
| Independent code / PR review (3–5 rounds) | `pr-reviewer` | `docs/wiki/non-functional-requirements.md`, `docs/wiki/debt-ledger.md` |
| Search hygiene, quiet scripts, RTK, subagents | `context-hygiene` | `docs/wiki/testing-strategy.md` |

## Global "What NOT to Load" (Unless Explicitly Required)
| Resource | Why |
| :--- | :--- |
| `node_modules/`, `.venv/`, `dist/`, `build/`, `.next/`, `target/` | Generated/vendored noise — pollutes context window |
| `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock`, `poetry.lock` | Huge machine-generated lockfiles |
| `.tmp/logs/`, `.worktrees/` (other tasks) | Ephemeral logs and sibling task sandboxes |
| Full `docs/raw/` archive | Read only the specific raw file being ingested |
| Unrelated source modules | Locate via `docs/wiki/index.md` → `fd` → `rg -l/-n` → bounded line reads |

## Fast Commands (Cross-Platform: macOS, Linux, Windows)
- Bootstrap & verify toolchain: `./scripts/init-workflow.sh` (Unix/Git Bash) or `.\scripts\init-workflow.ps1` (Windows PowerShell)
- Health check across harnesses: `node scripts/doctor.mjs`
- Run any noisy command quietly: `node scripts/run-quiet.mjs <label> -- <command...>`
- Safe worktree lifecycle: `node scripts/worktree.mjs <new|status|sync|cleanup> ...`
- Deterministic wiki health check: `node scripts/wiki-lint.mjs`
- Harvest Ponytail debt markers: `node scripts/harvest-debt.mjs`
