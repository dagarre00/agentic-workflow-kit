#!/usr/bin/env bash
set -euo pipefail

# Safe Git Worktree & Trunk-Based Branch Manager for Autonomous Agents.
# Prevents branching off stale main, cross-agent file collisions, and unmerged branch deletion.
#
# Commands:
#   ./scripts/worktree.sh new <type>/<slug>       Create branch & .worktrees/<slug> from fresh origin/main
#   ./scripts/worktree.sh status                  Show branch, worktree, PR state & suggested next step
#   ./scripts/worktree.sh sync                    Fetch origin/main and rebase current branch cleanly
#   ./scripts/worktree.sh cleanup <branch> [--force-abandon]
#                                                 Verify PR merged via gh, remove worktree & branch, ff main
#   ./scripts/worktree.sh list                    List active worktrees

REPO_ROOT="$(git rev-parse --show-toplevel)"
COMMON_GIT="$(git rev-parse --git-common-dir)"
MAIN_ROOT="$(cd "$COMMON_GIT/.." && pwd)"
WORKTREE_DIR="$MAIN_ROOT/.worktrees"

cmd="${1:-help}"
shift || true

validate_branch_name() {
  local b="$1"
  if [[ ! "$b" =~ ^(feat|fix|refactor|docs|chore|test|ci)/[a-z0-9][a-z0-9._-]*$ ]]; then
    echo "ERROR: Branch '$b' must match <type>/<kebab-slug> (types: feat, fix, refactor, docs, chore, test, ci)." >&2
    exit 1
  fi
}

base_ref() {
  if git -C "$MAIN_ROOT" remote get-url origin >/dev/null 2>&1; then
    git -C "$MAIN_ROOT" fetch --prune origin main >/dev/null 2>&1 || true
    if git -C "$MAIN_ROOT" rev-parse --verify origin/main >/dev/null 2>&1; then
      echo "origin/main"
      return
    fi
  fi
  echo "main"
}

case "$cmd" in
  new)
    branch="${1:-}"
    [ -n "$branch" ] || { echo "Usage: $0 new <type>/<slug>" >&2; exit 2; }
    validate_branch_name "$branch"
    slug="${branch#*/}"
    wt_path="$WORKTREE_DIR/$slug"
    base="$(base_ref)"
    mkdir -p "$WORKTREE_DIR"
    if [ -e "$wt_path" ]; then
      echo "ERROR: Worktree path already exists: $wt_path" >&2
      exit 1
    fi
    git -C "$MAIN_ROOT" worktree add -b "$branch" "$wt_path" "$base"
    echo "[ok] Created isolated worktree: $wt_path (branch: $branch, base: $base)"
    echo "Next: work inside $wt_path, commit with Conventional Commits, and push."
    ;;

  status)
    cur_branch="$(git symbolic-ref --short HEAD 2>/dev/null || echo 'DETACHED')"
    dirty="$(git status --porcelain | wc -l | tr -d ' ')"
    echo "Branch:   $cur_branch"
    echo "Worktree: $REPO_ROOT"
    echo "Dirty:    $dirty file(s)"
    if command -v gh >/dev/null 2>&1 && git remote get-url origin >/dev/null 2>&1 && [ "$cur_branch" != "main" ]; then
      pr_info="$(gh pr view "$cur_branch" --json number,state,url 2>/dev/null || true)"
      if [ -n "$pr_info" ]; then
        echo "PR:       $pr_info"
      else
        echo "PR:       none open yet"
      fi
    fi
    ;;

  sync)
    cur_branch="$(git symbolic-ref --short HEAD)"
    if [ "$cur_branch" = "main" ] || [ "$cur_branch" = "master" ]; then
      if git remote get-url origin >/dev/null 2>&1; then
        git pull --ff-only origin "$cur_branch"
      fi
      echo "[ok] Synced $cur_branch (fast-forward only)."
      exit 0
    fi
    base="$(base_ref)"
    git rebase "$base"
    echo "[ok] Rebased $cur_branch cleanly onto $base."
    ;;

  cleanup)
    branch="${1:-}"
    force_flag="${2:-}"
    [ -n "$branch" ] || { echo "Usage: $0 cleanup <branch> [--force-abandon]" >&2; exit 2; }
    if [ "$branch" = "main" ] || [ "$branch" = "master" ]; then
      echo "ERROR: Refusing to delete protected branch '$branch'." >&2
      exit 1
    fi
    if [ "$force_flag" != "--force-abandon" ]; then
      if ! command -v gh >/dev/null 2>&1; then
        echo "ERROR: gh CLI required to verify PR merge state before deleting '$branch' (or pass --force-abandon)." >&2
        exit 1
      fi
      pr_state="$(gh pr view "$branch" --json state --jq '.state' 2>/dev/null || echo 'UNKNOWN')"
      if [ "$pr_state" != "MERGED" ]; then
        echo "ERROR: PR for '$branch' has state '$pr_state' (expected MERGED). Refusing deletion to prevent lost work." >&2
        echo "  Pass --force-abandon only when explicitly discarding an unmerged spike." >&2
        exit 1
      fi
    fi
    slug="${branch#*/}"
    wt_path="$WORKTREE_DIR/$slug"
    if [ -d "$wt_path" ]; then
      git -C "$MAIN_ROOT" worktree remove --force "$wt_path"
      echo "[ok] Removed worktree $wt_path"
    fi
    if git -C "$MAIN_ROOT" show-ref --verify --quiet "refs/heads/$branch"; then
      git -C "$MAIN_ROOT" branch -D "$branch"
      echo "[ok] Deleted local branch $branch"
    fi
    if git -C "$MAIN_ROOT" remote get-url origin >/dev/null 2>&1; then
      git -C "$MAIN_ROOT" push origin --delete "$branch" >/dev/null 2>&1 || true
      git -C "$MAIN_ROOT" checkout main >/dev/null 2>&1 || true
      git -C "$MAIN_ROOT" pull --ff-only origin main >/dev/null 2>&1 || true
    fi
    echo "[ok] Cleanup complete for $branch."
    ;;

  list)
    git -C "$MAIN_ROOT" worktree list
    ;;

  *)
    echo "Usage: $0 <new|status|sync|cleanup|list> [args...]"
    exit 0
    ;;
esac
