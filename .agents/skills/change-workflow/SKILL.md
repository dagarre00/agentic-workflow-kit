---
name: change-workflow
description: Implement, verify, and open a PR for a code or config change using risk tiers and minimal token overhead.
license: MIT
---

# Change workflow

Solve the complete task with the smallest clear diff and the least token overhead that matches its risk.

## 1. Pick the change tier

| Tier | Examples | Docs to open | Verification | Review |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 (Trivial)** | Parameter/config tweak, typo/doc edit, localized 1-file fix | None (unless path is unknown) | Targeted check for touched area only | None |
| **Tier 2 (Standard)** | Feature, refactor, multi-file bugfix | 1–2 relevant pages via `docs/wiki/index.md` | Targeted tests while iterating; relevant suite once via `run-quiet.mjs` before push | Quick in-session self-check of `git diff` |
| **Tier 3 (High-Risk)** | Auth/permissions, payments, migrations, security, public API, deploy/infra | Relevant pages (`invariants.md`, `architecture.md`, `deployment.md`) | Full suite via `run-quiet.mjs` | Opt-in `risky-review` in a fresh subagent (1 round, max 2) |

## 2. Locate & implement cheaply
1. **Search in steps:** Check `docs/wiki/architecture.md` if you don't know the area; then `rg -l <symbol>` → `rg -n --max-count 10 <symbol> <dir>` → read only the 40–120 lines that matter.
2. **Check callers & tests** before editing. Fix bugs once at the root cause.
3. **Minimalism:** Reuse existing helpers/primitives/dependencies. Skip unrequested abstractions or speculative flags.
4. **Never cut:** Trust-boundary validation, error handling against silent data loss, security controls, or UI accessibility (`>= 4.5:1` contrast, keyboard focus, semantic labels).

## 3. Branch, verify & push
1. Start a normal branch: `git switch -c <type>/<slug>` (`feat`, `fix`, `refactor`, `docs`, `chore`, `test`, `ci`). Use `git worktree add` only when running parallel branches at the same time.
2. Ship a focused test for new non-trivial logic, parsers, money, or security checks—not for trivial parameter or copy edits already covered.
3. Run short single-file tests directly; wrap noisy suites/builds with `node scripts/run-quiet.mjs <label> -- <command>`. Inspect the log file only on failure.
4. Stage named files (avoid `git add -A`) and commit with `<type>(<scope>): <imperative summary>`.
5. Sync `docs/wiki/` via `wiki-sync` **only** if architecture, commands, user stories, invariants, or deployment env names changed.
6. Push (`git push -u origin HEAD`) and open a PR using `.github/pull_request_template.md`. **Never merge**—tell the user what changed and what you didn't check.

## 4. Long conversations
At a natural stopping point or context reminder: commit work in progress on the branch, summarize state in <= 10 lines, and suggest a fresh conversation.
