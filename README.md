# Agentic Workflow Kit

A lean starter kit for cutting AI coding token burn through **progressive-disclosure docs**, **risk-tiered verification**, and **quiet command output**.

Works identically in **Google Antigravity**, **Claude Code**, and **OpenAI Codex** on macOS, Linux, and Windows. Requires only Git and Node.js 20.11+ (plus `gh` if you open PRs from the CLI).

## What you get
- **Short shared instructions:** One compact `AGENTS.md` (`CLAUDE.md` loads it via `@AGENTS.md`) plus 3 focused skills in `.agents/skills/` loaded only on demand.
- **Risk-tiered workflow:** Parameter tweaks and trivial fixes run targeted checks with zero review-subagent overhead; full suites and fresh-context `risky-review` run only on high-risk changes.
- **Lean progressive-disclosure docs:** 6 small starter files in `docs/wiki/` (`index.md`, `architecture.md`, `commands.md`, `user-stories.md`, `invariants.md`, `deployment.md`), checked by `node scripts/wiki-lint.mjs` without staleness-date churn.
- **Quiet command runner:** `node scripts/run-quiet.mjs <label> -- <cmd>` compresses noisy passing test/build output to 1 line and failing output to a short excerpt + log path (pruning old logs automatically).
- **Lightweight safety guards:** Blocks accidental pushes/commits to `main`, agent merges, secrets in files/commits, and accidental whole-file reads of lockfiles/build output.

---

## Option 1: Create a new project from this template

### 1. Create the repository
Either click **Use this template → Create a new repository** on GitHub and clone it, or run:
```bash
gh repo create my-project --template dagarre00/agentic-workflow-kit --private --clone
cd my-project
```

### 2. Remove template-only files
- Delete the `<!-- kit-only:start -->` ... `<!-- kit-only:end -->` block at the bottom of `AGENTS.md`.
- Replace `README.md` with your project's own README.
- *(Optional)* Delete `.agents/tests/` and `.github/workflows/ci-kit-self-test.yml` (the self-test workflow already skips itself automatically outside `agentic-workflow-kit`).

### 3. Initialize your local clone
Run once per clone (works identically on macOS, Linux, and Windows):
```bash
node scripts/init-workflow.mjs
```
This activates `.githooks/` (secret scan on commit, `main` push guard), links `.claude/skills` to `.agents/skills`, and runs `scripts/doctor.mjs` to verify every layer.

### 4. Populate your progressive-disclosure docs
Fill in the starter files under `docs/wiki/` (or ask your AI agent to populate them with you):
- `docs/wiki/user-stories.md` — target user roles and initial acceptance criteria.
- `docs/wiki/architecture.md` — directory/module map and key entry points as you scaffold code.
- `docs/wiki/commands.md` — your stack's **targeted single-file** test command and **full suite** commands.
- `docs/wiki/invariants.md` — project-specific security, reliability, and settled tech decisions.
- `docs/wiki/deployment.md` — hosting services and required env var **names only** (never values).

Verify your links and secret checks anytime with `node scripts/wiki-lint.mjs`, then commit your initial setup.

### 5. Enable hooks & branch protection
Complete [One-time tool & GitHub setup](#one-time-tool--github-setup) below.

---

## Option 2: Onboard an existing project (or upgrade later)

### 1. Clone this kit
```bash
git clone https://github.com/dagarre00/agentic-workflow-kit.git
cd agentic-workflow-kit
```

### 2. Preview and install into your repository
Always run `--dry-run` first to see exactly what will be added, merged, or left alone:
```bash
node scripts/install.mjs /path/to/your-project --dry-run
node scripts/install.mjs /path/to/your-project
```
What `install.mjs` does safely:
- **Adds** missing workflow files (`.agents/hooks/`, `.agents/skills/`, `scripts/`, `.githooks/`, `.github/workflows/ci-guardrails.yml`, `docs/wiki/`).
- **Merges** into existing `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.gitattributes`, `.claude/settings.json`, `.agents/hooks.json`, and `.codex/hooks.json` without wiping your custom rules or hooks.
- **Skips** kit-only files (`README.md`, `LICENSE`, `.agents/tests/`, `.github/workflows/ci-kit-self-test.yml`) and strips the `kit-only` block from `AGENTS.md`.
- **Preserves** customized files and existing Git hook setups (such as Husky or lefthook).

### 3. Review and initialize inside your project
```bash
cd /path/to/your-project
git status
git diff
node scripts/init-workflow.mjs
```
If your repo already has custom Git hooks (e.g. Husky), `init-workflow.mjs` leaves `core.hooksPath` untouched and prints the two lines to add to your existing `pre-commit` and `pre-push` hooks.

### 4. Bootstrap `docs/wiki/` from your existing codebase
Create a branch (`git switch -c docs/onboard-workflow`) and hand your AI agent a one-time onboarding prompt:

> Scan this repository once and populate `docs/wiki/architecture.md` (directory map + entry points), `docs/wiki/commands.md` (targeted single-file test + full lint/typecheck/test/build commands), `docs/wiki/user-stories.md` (core roles + key user flows), `docs/wiki/invariants.md` (auth/security/data rules), and `docs/wiki/deployment.md` (services + env var names only — zero values). Keep every page concise (<200 lines) and run `node scripts/wiki-lint.mjs`.

Commit the onboarding changes, push your branch, and open a pull request.

### Upgrading an onboarded project later
Pull the latest kit and re-run `install.mjs`:
```bash
cd /path/to/agentic-workflow-kit
git pull --ff-only
node scripts/install.mjs /path/to/your-project --dry-run
node scripts/install.mjs /path/to/your-project
```
Unedited kit files upgrade automatically; files you customized are left untouched and listed so you can compare them.

---

## One-time tool & GitHub setup
- **Every teammate / fresh clone:** run `node scripts/init-workflow.mjs` once after cloning.
- **Antigravity:** open the repository folder and choose to trust it (project hooks load only in trusted folders).
- **Claude Code:** works automatically once `init-workflow.mjs` links `.claude/skills`.
- **Codex:** run `/hooks` once and trust `.codex/hooks.json`.
- **GitHub:** enable branch protection for `main` in **Settings → Branches** (require pull requests and the `workflow-guardrails` status check).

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
