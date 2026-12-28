# Project instructions

Applies in Antigravity, Claude Code, and Codex.

## Rules
- **`main` belongs to people.** Work on a branch (`git switch -c <type>/<slug>`) and open a pull request. Never push to `main` or merge.
- **Match effort to risk:**
  - **Tier 1 (Trivial):** parameter/config tweak, copy/doc fix, single-function change. Skip upfront wiki tour, run only targeted checks for the touched area, no `risky-review` subagent.
  - **Tier 2 (Standard):** feature, refactor, multi-file bugfix. Open only 1–2 relevant wiki pages, iterate with targeted tests, run the relevant suite once via `run-quiet.mjs` before pushing, quick in-session diff check.
  - **Tier 3 (High-risk):** auth/permissions, payments, migrations, security boundaries, public APIs, deploy/infra. Run full verification via `run-quiet.mjs` and opt into `risky-review` in a fresh subagent.
- **Load only what you need.** Search first (`rg -l` → `rg -n` → bounded line reads). Skip lockfiles and build output.
- **Read before you write.** Check callers and tests, then make the smallest complete change. Never cut validation, error handling, security, or accessibility.
- **Test logic that can break.** End your reply with what you didn't check.
- **Never write secret values** anywhere in the repo (`docs/wiki/deployment.md` lists names only).
- **Never discard unsaved work** or use `--force` without explicit user agreement.
- **Subagents are only for heavy or noisy work** (searching >10 files, long un-quietable loops, or Tier 3 `risky-review`).

## Commands
- Noisy tests/builds: `node scripts/run-quiet.mjs <label> -- <command>`
- Check docs: `node scripts/wiki-lint.mjs` · Check setup: `node scripts/doctor.mjs`

## Progressive disclosure docs
- `docs/wiki/index.md` — 1-line catalog of every project doc (open when you need background, not on Tier 1 tasks).
- `docs/wiki/architecture.md` — directory/module map to locate code without blind searches.
- `docs/wiki/commands.md` — targeted single-file checks and full verification commands.

<!-- kit-only:start -->
## Template repo rule (remove in projects created from this template)
- While this repository is the `agentic-workflow-kit` template, keep `docs/wiki/` and `AGENTS.md` as blank starter templates. Do not add kit-specific ADRs, rules, or project wiki entries.
<!-- kit-only:end -->
