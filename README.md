# Agentic Workflow Kit

A lean starter kit for cutting AI coding token burn through **progressive-disclosure docs**, **risk-tiered verification**, and **quiet command output**.

Works identically in **Google Antigravity**, **Claude Code**, and **OpenAI Codex** on macOS, Linux, and Windows. Requires only Git and Node.js 20.11+ (plus `gh` if you open PRs from the CLI).

## What you get
- **Short shared instructions:** One compact `AGENTS.md` (`CLAUDE.md` loads it via `@AGENTS.md`) plus 3 focused skills in `.agents/skills/` loaded only on demand.
- **Risk-tiered workflow:** Parameter tweaks and trivial fixes run targeted checks with zero review-subagent overhead; full suites and fresh-context `risky-review` run only on high-risk changes.
- **Lean progressive-disclosure docs:** 6 small starter files in `docs/wiki/` (`index.md`, `architecture.md`, `commands.md`, `user-stories.md`, `invariants.md`, `deployment.md`), checked by `node scripts/wiki-lint.mjs` without staleness-date churn.
- **Quiet command runner:** `node scripts/run-quiet.mjs <label> -- <cmd>` compresses noisy passing test/build output to 1 line and failing output to a short excerpt + log path (pruning old logs automatically).
- **Lightweight safety guards:** Blocks accidental pushes/commits to `main`, agent merges, secrets in files/commits, and accidental whole-file reads of lockfiles/build output.

## Set up

### New project
1. Click **Use this template** on GitHub and clone the result.
2. Remove the `<!-- kit-only:start -->` ... `<!-- kit-only:end -->` block from `AGENTS.md`, replace `README.md`, and optionally delete `.agents/tests/` and `.github/workflows/ci-kit-self-test.yml` (skipped automatically outside this template repo).
3. Run once per clone:
   ```bash
   node scripts/init-workflow.mjs
   ```

### Existing project (or upgrading)
From a clone of this kit:
```bash
node scripts/install.mjs /path/to/project --dry-run   # preview
node scripts/install.mjs /path/to/project
```
It adds missing files, updates unedited kit files, merges shared configs (`AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.gitattributes`, harness hook configs), and skips kit-only files (`.agents/tests/`, `ci-kit-self-test.yml`). Then run `node scripts/init-workflow.mjs` in the project.

### Enable harness hooks
- **Antigravity:** open the folder and choose to trust it.
- **Codex:** run `/hooks` once and trust `.codex/hooks.json`.
- **GitHub:** turn on branch protection for `main` in **Settings → Branches** (require PRs and the `workflow-guardrails` check).

## Skills

| Skill | Use it when |
| :--- | :--- |
| `change-workflow` | Planning, implementing, testing, or opening a PR for a change |
| `wiki-sync` | Updating or checking `docs/wiki/` after durable architecture, command, story, invariant, or deployment changes |
| `risky-review` | Opt-in fresh-context review **only** for Tier 3 high-risk changes or when explicitly requested |

## Scripts

| Script | Purpose |
| :--- | :--- |
| `scripts/run-quiet.mjs` | Compress noisy test/lint/build output to 1 line on pass or short excerpt on failure |
| `scripts/wiki-lint.mjs` | Check `docs/wiki/` for broken links, orphan pages, secrets, and >250-line pages |
| `scripts/scan-secrets.mjs` | Scan staged diffs or commit ranges for secrets (used by `.githooks/pre-commit` and CI) |
| `scripts/init-workflow.mjs` | Configure `.githooks`, link `.claude/skills`, and run `doctor.mjs` |
| `scripts/doctor.mjs` | Verify hooks, git hooks, skill links, shared files, CI, and wiki health |
| `scripts/install.mjs` | Add or upgrade the kit in an existing repository |

## Safety layers

| Layer | Stops | Limits |
| :--- | :--- | :--- |
| GitHub branch protection | Direct pushes to `main`, merges with failing checks | Configured in GitHub Settings; public repos only on GitHub Free |
| CI (`ci-guardrails.yml`) | Secrets in PR diffs, broken wiki links/orphans | Runs after push |
| Git hooks (`.githooks/`) | Commits with secrets, pushes to `main` | Active after `node scripts/init-workflow.mjs`; `--no-verify` skips them |
| Agent guard (`.agents/hooks/`) | Common accidents and unbounded lockfile reads | Accident guard, not a security boundary |

For reviewed secret-scanner false positives, add a comment containing `secret-guard: allow` on that line.

## Changing the kit
Keep `docs/wiki/` and `AGENTS.md` free of kit-specific project entries. After changing hooks or scripts, run:
```bash
node --test .agents/tests/kit.test.mjs
```
