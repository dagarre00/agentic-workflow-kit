---
name: git-autopilot
description: Branch, commit, open a pull request and clean up after the merge. Use for any Git or GitHub task.
license: MIT
---

# Git autopilot

A person approves and merges every pull request. Everything before and after that is yours.

## What protects `main`
| Layer | Stops | Limits |
| :--- | :--- | :--- |
| GitHub branch protection | Direct pushes, merges with failing checks | On GitHub Free, public repositories only |
| `.githooks/` | Commits with secrets, pushes to `main` | Skipped by `--no-verify` |
| Agent guard (`.agents/hooks/`) | Common accidents, before they run | Reads command text, so unusual commands get past it |

If a layer blocks you, don't look for another way to run the same thing. Tell the user.

## 1. Start
`<type>` is feat, fix, refactor, docs, chore, test or ci. Always start from the latest `main`, not from another branch.
- **One branch at a time:** `git fetch origin`, then `git checkout --no-track -b <type>/<slug> origin/main`
- **Parallel branches:** `node scripts/worktree.mjs new <type>/<slug>`, then work in the folder it prints.

Track tasks in GitHub Issues, and link the issue in the pull request. Aim for under 400 changed lines per pull request.

## 2. Commit
- Use `<type>(<scope>): <imperative summary>`, for example `fix(auth): reject expired tokens`.
- Stage named files, not `git add -A`.
- While working, run the targeted tests for what you changed. Before opening a pull request, run the full suite, lint and type checks. Always use `node scripts/run-quiet.mjs`, plus `node scripts/wiki-lint.mjs` if docs changed.

## 3. Push
```bash
node scripts/worktree.mjs sync   # rebases onto the latest main
git push -u origin HEAD          # after a rebase of a pushed branch: git push --force-with-lease
```

## 4. Review
1. Open the pull request with `.github/pull_request_template.md` filled in.
2. Run **one** review round with `pr-reviewer`, in a fresh subagent if your tool has them.
3. Fix what is valid. Give a reason for anything you reject.
4. Do another round, up to **three in total**, only if the change is risky: login or permissions, payments, stored data or migrations, security, public APIs, deployment, or a serious finding in the last round.
5. When checks pass, tell the user it is ready, what changed and what you didn't check.

## 5. Clean up after the merge
If the branch is checked out in the main folder, switch that folder to `main` first.
```bash
node scripts/worktree.mjs cleanup <type>/<slug>
```
If it stops, it lists files or commits that exist nowhere else. Show the user that list and ask. Use `--force-abandon` only after they agree to lose it.

## Turning on branch protection
Someone with admin rights runs `node scripts/protect-main.mjs`. Use `--check` to see the current state.
