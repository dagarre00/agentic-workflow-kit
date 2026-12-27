#!/usr/bin/env bash
set -euo pipefail

# Idempotent macOS / Linux / Git Bash bootstrapper for the Agentic Workflow Kit.
# Native Windows PowerShell users: run `.\scripts\init-workflow.ps1` instead.
#
# Usage:
#   ./scripts/init-workflow.sh [--install-rtk] [--global] [--setup-github-protection]

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
INSTALL_RTK=0
INSTALL_GLOBAL=0
SETUP_GH=0

for arg in "$@"; do
  case "$arg" in
    --install-rtk) INSTALL_RTK=1 ;;
    --global) INSTALL_GLOBAL=1 ;;
    --setup-github-protection) SETUP_GH=1 ;;
    -h|--help)
      echo "Usage: $0 [--install-rtk] [--global] [--setup-github-protection]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

echo "==> Bootstrapping Agentic Workflow Kit in: $REPO_ROOT"

if git -C "$REPO_ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git -C "$REPO_ROOT" config core.symlinks true
  git -C "$REPO_ROOT" config core.hooksPath .githooks
  echo "  [ok] Git core.symlinks=true and core.hooksPath=.githooks"
fi

mkdir -p "$REPO_ROOT/.agents/skills" "$REPO_ROOT/.claude"
if [ -L "$REPO_ROOT/.claude/skills" ] || [ ! -e "$REPO_ROOT/.claude/skills" ]; then
  ln -sfn "../.agents/skills" "$REPO_ROOT/.claude/skills"
  echo "  [ok] Symlink verified: .claude/skills -> ../.agents/skills"
else
  echo "  [warn] .claude/skills exists as a non-symlink; on Windows run .\\scripts\\init-workflow.ps1" >&2
fi

chmod +x "$REPO_ROOT/.agents/hooks/"*.mjs "$REPO_ROOT/.githooks/"* "$REPO_ROOT/scripts/"*.sh "$REPO_ROOT/scripts/"*.mjs 2>/dev/null || true
echo "  [ok] Executable permissions applied to hooks and scripts"

if [ "$INSTALL_RTK" -eq 1 ]; then
  if command -v rtk >/dev/null 2>&1; then
    echo "  [ok] rtk already installed: $(rtk --version 2>/dev/null || echo 'present')"
  elif command -v brew >/dev/null 2>&1; then
    echo "  [..] Installing rtk via Homebrew..."
    brew install rtk
  else
    echo "  [..] Installing rtk via official installer..."
    curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/master/install.sh | sh
  fi
fi

if [ "$INSTALL_GLOBAL" -eq 1 ]; then
  for target in "$HOME/.agents/skills" "$HOME/.claude/skills" "$HOME/.gemini/config/skills"; do
    mkdir -p "$target"
    for skill_dir in "$REPO_ROOT/.agents/skills/"*; do
      [ -d "$skill_dir" ] || continue
      name="$(basename "$skill_dir")"
      ln -sfn "$skill_dir" "$target/$name"
    done
    echo "  [ok] Linked skills globally into $target"
  done
fi

if [ "$SETUP_GH" -eq 1 ]; then
  if ! command -v gh >/dev/null 2>&1; then
    echo "  [warn] gh CLI not installed; skipping GitHub branch protection setup."
  else
    repo_json="$(gh repo view --json nameWithOwner,isPrivate 2>/dev/null || true)"
    if [ -z "$repo_json" ]; then
      echo "  [warn] No GitHub remote detected yet; push repo first then re-run --setup-github-protection."
    else
      nwo="$(node -e 'console.log(JSON.parse(process.argv[1]).nameWithOwner)' "$repo_json")"
      is_priv="$(node -e 'console.log(JSON.parse(process.argv[1]).isPrivate)' "$repo_json")"
      if [ "$is_priv" = "true" ]; then
        echo "  [info] $nwo is PRIVATE. GitHub Free does not enable server-side rulesets on private repos."
        echo "  [ok]   Free-tier 3-layer guardrails active instead: PreToolUse hooks + .githooks/ + GitHub Actions CI."
      else
        echo "  [..] Applying main branch protection on public repo $nwo..."
        gh api -X PUT "repos/$nwo/branches/main/protection" \
          -H "Accept: application/vnd.github+json" \
          -f required_status_checks='{"strict":true,"contexts":["workflow-guardrails"]}' \
          -f enforce_admins=false \
          -f required_pull_request_reviews='{"required_approving_review_count":1,"dismiss_stale_reviews":true}' \
          -f restrictions=null >/dev/null && echo "  [ok] Public repo branch protection applied on main." || \
          echo "  [warn] Could not apply branch protection via API (check gh token scopes or configure in GitHub Settings)."
      fi
    fi
  fi
fi

echo "==> Toolchain Status:"
for tool in git node gh rg fd ast-grep rtk; do
  if command -v "$tool" >/dev/null 2>&1; then
    printf "  [ok]      %-10s (%s)\n" "$tool" "$(command -v "$tool")"
  else
    case "$tool" in
      rtk)         printf "  [missing] %-10s (optional — run '%s --install-rtk' for 56-90%% bash token savings)\n" "$tool" "$0" ;;
      fd|ast-grep) printf "  [missing] %-10s (recommended for low-noise code search)\n" "$tool" ;;
      *)           printf "  [missing] %-10s (install recommended)\n" "$tool" ;;
    esac
  fi
done

echo "==> Codex Reminder: On first session, run /hooks in Codex CLI to trust .codex/hooks.json."
echo "==> Running self-test suite (node scripts/doctor.mjs)..."
node "$REPO_ROOT/scripts/doctor.mjs"
