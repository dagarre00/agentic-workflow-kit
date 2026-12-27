#Requires -Version 5.1
<#
.SYNOPSIS
  Native Windows PowerShell bootstrapper for the Agentic Workflow Kit.
  Requires NO administrator privileges and NO Windows Developer Mode.

.EXAMPLE
  .\scripts\init-workflow.ps1
  .\scripts\init-workflow.ps1 -InstallRtk
  .\scripts\init-workflow.ps1 -Global
  .\scripts\init-workflow.ps1 -SetupGithubProtection
#>
param(
  [switch]$InstallRtk,
  [switch]$Global,
  [switch]$SetupGithubProtection
)

$ErrorActionPreference = "Stop"
$RepoRoot = (git rev-parse --show-toplevel 2>$null)
if (-not $RepoRoot) { $RepoRoot = (Get-Location).Path }
$RepoRoot = [System.IO.Path]::GetFullPath($RepoRoot)

Write-Host "==> Bootstrapping Agentic Workflow Kit (Windows) in: $RepoRoot"

# 1. Configure Git hooks (.githooks runs via Git for Windows' bundled bash)
git -C $RepoRoot config core.hooksPath .githooks
Write-Host "  [ok] Git core.hooksPath=.githooks"

# 2. Repair .claude\skills -> .agents\skills (true symlink if Developer Mode enabled, else admin-free NTFS Junction)
$AgentsSkills = Join-Path $RepoRoot ".agents\skills"
$ClaudeDir = Join-Path $RepoRoot ".claude"
$ClaudeSkills = Join-Path $ClaudeDir "skills"
New-Item -ItemType Directory -Force -Path $AgentsSkills | Out-Null
New-Item -ItemType Directory -Force -Path $ClaudeDir | Out-Null

$NeedsRepair = $true
if (Test-Path $ClaudeSkills) {
  $item = Get-Item $ClaudeSkills -Force
  if ($item.LinkType -in @("SymbolicLink", "Junction")) {
    $NeedsRepair = $false
    Write-Host "  [ok] .claude\skills is already a valid $($item.LinkType)"
  }
}

if ($NeedsRepair) {
  # Remove plain-text symlink stub checked out when core.symlinks=false
  if (Test-Path $ClaudeSkills) {
    $item = Get-Item $ClaudeSkills -Force
    if (-not $item.PSIsContainer) {
      Remove-Item $ClaudeSkills -Force
    } else {
      Write-Warning ".claude\skills is a real directory; merge into .agents\skills and re-run."
      $NeedsRepair = $false
    }
  }
  if ($NeedsRepair) {
    # Try native Git symlink first (works if Developer Mode is enabled); else fall back to admin-free NTFS Junction
    $symlinkWorked = $false
    try {
      New-Item -ItemType SymbolicLink -Path $ClaudeSkills -Target "..\.agents\skills" -ErrorAction Stop | Out-Null
      git -C $RepoRoot config core.symlinks true
      $symlinkWorked = $true
      Write-Host "  [ok] Created native symlink .claude\skills -> ..\.agents\skills"
    } catch {
      if (Test-Path $ClaudeSkills) { Remove-Item $ClaudeSkills -Force }
      New-Item -ItemType Junction -Path $ClaudeSkills -Target $AgentsSkills | Out-Null
      # Keep `git status` clean when using a Junction instead of mode 120000 symlink
      git -C $RepoRoot update-index --skip-worktree .claude/skills 2>$null
      Write-Host "  [ok] Created admin-free NTFS Junction .claude\skills -> .agents\skills (marked skip-worktree)"
    }
  }
}

# 3. Optional: install RTK (Rust Token Killer) via winget
if ($InstallRtk) {
  if (Get-Command rtk -ErrorAction SilentlyContinue) {
    Write-Host "  [ok] rtk already installed: $(rtk --version 2>$null)"
  } elseif (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "  [..] Installing rtk via winget..."
    winget install rtk-ai.rtk
  } else {
    Write-Warning "winget not found. Install RTK manually: https://github.com/rtk-ai/rtk"
  }
}

# 4. Optional: link canonical skills globally for agy, Claude Code, and Codex via NTFS Junctions
if ($Global) {
  $Targets = @(
    (Join-Path $env:USERPROFILE ".agents\skills"),
    (Join-Path $env:USERPROFILE ".claude\skills"),
    (Join-Path $env:USERPROFILE ".gemini\config\skills")
  )
  foreach ($target in $Targets) {
    New-Item -ItemType Directory -Force -Path $target | Out-Null
    foreach ($skill in (Get-ChildItem $AgentsSkills -Directory)) {
      $dest = Join-Path $target $skill.Name
      if (Test-Path $dest) { Remove-Item $dest -Force -Recurse }
      New-Item -ItemType Junction -Path $dest -Target $skill.FullName | Out-Null
    }
    Write-Host "  [ok] Linked skills globally into $target"
  }
}

# 5. Optional: GitHub branch protection check (GitHub Free compatible)
if ($SetupGithubProtection) {
  if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    Write-Warning "gh CLI not installed; skipping GitHub branch protection setup."
  } else {
    $repoJson = gh repo view --json nameWithOwner,isPrivate 2>$null
    if ($repoJson) {
      $info = $repoJson | ConvertFrom-Json
      if ($info.isPrivate) {
        Write-Host "  [info] $($info.nameWithOwner) is PRIVATE (GitHub Free has no server-side rulesets on private repos)."
        Write-Host "  [ok]   Free-tier 3-layer guardrails active: PreToolUse hooks + .githooks + GitHub Actions CI."
      } else {
        Write-Host "  [..] Applying main branch protection on public repo $($info.nameWithOwner)..."
        gh api -X PUT "repos/$($info.nameWithOwner)/branches/main/protection" `
          -H "Accept: application/vnd.github+json" `
          -f 'required_status_checks={"strict":true,"contexts":["workflow-guardrails"]}' `
          -f enforce_admins=false `
          -f 'required_pull_request_reviews={"required_approving_review_count":1,"dismiss_stale_reviews":true}' `
          -f restrictions=null | Out-Null
        Write-Host "  [ok] Public repo branch protection applied on main."
      }
    }
  }
}

# 6. Tool inventory summary
Write-Host "==> Toolchain Status:"
foreach ($tool in @("git", "node", "gh", "rg", "fd", "ast-grep", "rtk")) {
  $found = Get-Command $tool -ErrorAction SilentlyContinue
  if ($found) {
    Write-Host ("  [ok]      {0,-10} ({1})" -f $tool, $found.Source)
  } elseif ($tool -eq "rtk") {
    Write-Host ("  [missing] {0,-10} (optional — run '.\scripts\init-workflow.ps1 -InstallRtk')" -f $tool)
  } else {
    Write-Host ("  [missing] {0,-10} (recommended)" -f $tool)
  }
}

Write-Host "==> Codex Reminder: On first session, run /hooks in Codex CLI to trust .codex/hooks.json."
Write-Host "==> Running self-test suite (node scripts/doctor.mjs)..."
node (Join-Path $RepoRoot "scripts\doctor.mjs")
exit $LASTEXITCODE
