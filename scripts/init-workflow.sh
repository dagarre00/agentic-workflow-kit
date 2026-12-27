#!/usr/bin/env bash
set -euo pipefail

# Idempotent bootstrapper for the Agentic Workflow Kit.
# Usage:
#   ./scripts/init-workflow.sh
#   ./scripts/init-workflow.sh --install-rtk
#   ./scripts/init-workflow.sh --global
#   ./scripts/init-workflow.sh --setup-github-protection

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

# 1. Git config: symlinks + local .githooks (vital for GitHub Free private repos)
if git -C "$REPO_ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git -C "$REPO_ROOT" config core.symlinks true
  git -C "$REPO_ROOT" config core.hooksPath .githooks
  echo "  [ok] Git core.symlinks=true and core.hooksPath=.githooks"
fi

# 2. Ensure canonical symlink .claude/skills -> ../.agents/skills
mkdir -p "$REPO_ROOT/.agents/skills" "$REPO_ROOT/.claude"
if [ -L "$REPO_ROOT/.claude/skills" ] || [ ! -e "$REPO_ROOT/.claude/skills" ]; then
  ln -sfn "../.agents/skills" "$REPO_ROOT/.claude/skills"
  echo "  [ok] Symlink verified: .claude/skills -> ../.agents/skills"
else
  echo "  [warn] .claude/skills exists as a real directory; please merge into .agents/skills and replace with symlink." >&2
fi

# 3. Ensure executable permissions on hooks & scripts
chmod +x "$REPO_ROOT/.agents/hooks/"*.py "$REPO_ROOT/.githooks/"* "$REPO_ROOT/scripts/"*.sh 2>/dev/null || true
echo "  [ok] Executable permissions applied to hooks and scripts"

# 4. Optional: install RTK (Rust Token Killer)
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

# 5. Optional: link canonical skills globally for agy, Claude Code, and Codex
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

# 6. Optional: configure GitHub branch protection if public repo (GitHub Free compatible)
if [ "$SETUP_GH" -eq 1 ]; then
  if ! command -v gh >/dev/null 2>&1; then
    echo "  [warn] gh CLI not installed; skipping GitHub branch protection setup."
  else
    repo_json="$(gh repo view --json nameWithOwner,isPrivate 2>/dev/null || true)"
    if [ -z "$repo_json" ]; then
      echo "  [warn] No GitHub remote detected yet; push repo first then re-run --setup-github-protection."
    else
      nwo="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["nameWithOwner"])' "$repo_json")"
      is_priv="$(python3 -c 'import json,sys; print(str(json.loads(sys.argv[1])["isPrivate"]).lower())' "$repo_json")"
      if [ "$is_priv" = "true" ]; then
        echo "  [info] $nwo is PRIVATE. GitHub Free does not enable server-side rulesets on private repos."
        echo "  [ok]   Free-tier 3-layer guardrails active instead: PreToolUse hooks + .githooks/ + GitHub Actions CI."
      else
        echo "  [..] Applying main branch protection ruleset on public repo $nwo..."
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

# 7. Tool inventory summary
echo "==> Toolchain Status:"
for tool in git python3 gh rg fd ast-grep rtk; do
  if command -v "$tool" >/dev/null 2>&1; then
    printf "  [ok]      %-10s (%s)\n" "$tool" "$(command -v "$tool")"
  else
    case "$tool" in
      rtk)      printf "  [missing] %-10s (optional — run '%s --install-rtk' for 56-90%% bash token savings)\n" "$tool" "$0" ;;
      fd|ast-grep) printf "  [missing] %-10s (recommended for low-noise code search)\n" "$tool" ;;
      *)        printf "  [missing] %-10s (install recommended)\n" "$tool" ;;
    esac
  fi
done

echo "==> Codex Reminder: On first session, run /hooks in Codex CLI to trust .codex/hooks.json."
echo "==> Running self-test suite (scripts/doctor.sh)..."
"$REPO_ROOT/scripts/doctor.sh"
