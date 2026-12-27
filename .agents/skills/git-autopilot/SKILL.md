---
name: git-autopilot
description: >-
  Manage end-to-end autonomous Git and GitHub lifecycle using trunk-based
  short-lived branches, isolated git worktrees, Conventional Commits, PR
  creation, fresh-agent review loops, and PR-verified post-merge cleanup while
  enforcing the human merge gate on main. Use for any branching, committing,
  pushing, PR, rebase, or cleanup task. Do not use for writing code specs or
  conducting interviews.
license: MIT
compatibility: Antigravity (agy), Claude Code, OpenAI Codex
---

# Git Autopilot (Trunk-Based Worktrees + Human Gate on `main`)

Agents own 100% of Git operations cleanly and safely. Humans review outcomes and hold the **final approval & squash-merge gate on `main`**.

## Hard Invariants (Enforced by Hooks + `.githooks/`)
- **NEVER** commit directly to `main`, push directly to `main`, force-push `main`, or run `gh pr merge` into `main`.
- **NEVER** delete a branch with `git branch -D` directly—always use `./scripts/worktree.sh cleanup` so `gh` verifies the PR is `MERGED` first.
- **NEVER** branch from stale local `main`—always fetch `origin/main` first.
- **Keep PRs small & focused:** target **<400 LOC** changed per PR; decompose larger epics into sequential PRs.

## Workflow Lifecycle

### 1. Start Task in an Isolated Worktree
```bash
./scripts/worktree.sh new <type>/<slug>
# Allowed <type>: feat | fix | refactor | docs | chore | test | ci
# Creates .worktrees/<slug> branched from fresh origin/main
```
- Run all implementation, testing, and commits inside `.worktrees/<slug>` so concurrent subagents never collide.
- Update `docs/wiki/todo.md` to mark the task `in-progress` with its branch name.

### 2. Atomic Conventional Commits
- Format: `<type>(<scope>): <imperative summary>` (e.g., `feat(auth): validate session token expiry`).
- Stage explicit paths—avoid blind `git add -A` when scratch files exist.
- Before pushing, run quiet verification:
  - Stack lint + typecheck + unit tests via `./scripts/run-quiet.sh`
  - `./scripts/wiki-lint.sh` (verify wiki sync & zero secrets in `inventory.md`)
  - `./scripts/harvest-debt.sh` (if any `shortcut:` comments were added/removed)

### 3. Rebase & Push Safely
```bash
./scripts/worktree.sh sync    # Fetches origin/main and rebases cleanly
git push -u origin HEAD       # After rebase on your own feature branch: git push --force-with-lease
```

### 4. Open PR & Run Fresh-Context Adversarial Review Loop (3–5 Rounds)
1. Open the PR with `gh pr create --fill` using `.github/pull_request_template.md` (include scope, test evidence, Ponytail skipped/risk lines, wiki pages updated, and any HTML UI/interview links).
2. Spawn a **fresh independent subagent** using the `pr-reviewer` skill (`max 5 rounds`, stop early on zero findings):
   - Reviewer inspects touched files + diff and posts structured findings (or inline PR comments).
   - Implementer fixes valid findings, replies with rationale for any rejected finding (passing rejection reasons to the next reviewer so rejected nits never loop), pushes, and re-runs quiet tests.
   - If still finding issues after round 5, stop and escalate to the human with remaining trade-offs.
3. Verify GitHub Actions CI (`gh pr checks --watch` or quiet poll) is green.
4. Apply label `ready-for-human` (`gh pr edit --add-label ready-for-human`, creating the label if missing) and notify the human reviewer with a concise 1-screen summary.

### 5. Post-Merge Cleanup (After Human Squash-Merges on GitHub)
```bash
./scripts/worktree.sh cleanup <type>/<slug>
```
This script verifies `gh pr view --json state` equals `MERGED`, deletes the remote & local branch safely, removes `.worktrees/<slug>`, and fast-forwards local `main` (`git pull --ff-only`).

## GitHub Free Account Defense-in-Depth
- **Public repos (Free):** Run `./scripts/init-workflow.sh --setup-github-protection` (or `.\scripts\init-workflow.ps1 -SetupGithubProtection` on Windows) to enable GitHub Rulesets on `main`.
- **Private repos (Free):** Server-side branch protection requires GitHub Pro; safety is enforced locally via `.agents/hooks/pre_tool_use.mjs` + `.githooks/pre-commit` + `.githooks/pre-push` + `.github/workflows/ci-guardrails.yml`.
