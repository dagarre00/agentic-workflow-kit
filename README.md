# Agentic Workflow Kit

A starter kit for projects where AI agents write the code, docs and pull requests, and people make the decisions and merge.

It works the same in **Google Antigravity**, **Claude Code** and **OpenAI Codex**, on macOS, Linux and Windows. It needs Git and Node.js 20.11 or later, and has no other dependencies. The GitHub CLI (`gh`) is needed for pull requests and cleanup.

## What you get
- **Shared instructions.** One short `AGENTS.md`, plus eight skills in `.agents/skills/` that load only when needed.
- **A guard against accidents.** It stops agents from committing or pushing to `main`, merging pull requests, or writing secrets into files.
- **A secret check** on every commit and in CI.
- **One folder per task**, with a cleanup that stops if anything would be lost.
- **Offline HTML pages** for interviews and design choices, which you can send to anyone.
- **Project docs** in `docs/wiki/`, with a checker for broken links and missing pages.

## Set up

### New project
Click **Use this template** on GitHub, clone the result, remove the `<!-- kit-only:start -->` block from `AGENTS.md` (and replace `README.md` with your own), then run the setup below.

### Existing project (or upgrading)
From a clone of this kit:
```bash
node scripts/install.mjs /path/to/project --dry-run   # shows what it would do
node scripts/install.mjs /path/to/project
```
It adds missing files, updates kit files you haven't edited, replaces the kit's own hook entries in place, and merges into `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.gitattributes` and the tools' settings. Customized files are left alone and listed. For reviewed secret-check false positives, add a comment containing `secret-guard: allow` on that line.

### In every clone
```bash
./scripts/init-workflow.sh        # macOS, Linux, Git Bash
.\scripts\init-workflow.ps1       # Windows PowerShell, no admin rights needed
```
This turns on the Git hooks, links the skills for Claude Code and tests each layer. Then:
- **Antigravity:** open the folder and choose to trust it. Project hooks don't load until you do.
- **Codex:** run `/hooks` once and trust `.codex/hooks.json`.

### Protect `main` on GitHub
```bash
node scripts/protect-main.mjs
```
Run this with an account that has admin rights. Every change then needs a pull request with passing checks. On GitHub Free this only works for **public** repositories.

## What protects you, and what doesn't

| Layer | Stops | Limits |
| :--- | :--- | :--- |
| GitHub branch protection | Direct pushes to `main`, merges with failing checks | Public repositories only on GitHub Free. Off until you run the command above |
| CI | Secrets in a pull request, a broken setup | Runs after the push, so a leaked secret must still be revoked |
| Git hooks | Commits with secrets, pushes to `main` | Off until setup runs in that clone. `--no-verify` skips them |
| Agent guard | Common accidents, before they run | Reads command text, so unusual commands get past it. If it breaks, it lets commands through |

The guard is there to catch mistakes. It won't stop an agent or a person who is trying to get around it.

## Does it save tokens?
**Not overall, in the last full test.** On 2026-12-27 an earlier version was measured in 168 Claude Code sessions on a small sample project, using Haiku and Sonnet:

| Setup | Cost compared with no kit |
| :--- | :--- |
| The kit | 10% to 51% more |
| The kit, told to follow every rule | 128% to 210% more |

Every setup completed the tasks, so the extra cost bought no better results on them. Since then, the always-loaded text was cut from about 2,900 tokens to about 900 (measured with Claude; ~630–870 tokens in installed projects), and the four largest on-demand skills were trimmed by ~42%–51% (bringing all 8 skills combined from ~6,150 to ~4,350 tokens). Those counts predate later additions: `AGENTS.md` has since grown by about 0.8 KB, and the skills by about 10% combined. The full multi-session comparison hasn't been repeated yet, and live end-to-end sessions haven't been measured in Antigravity or Codex.

One part clearly saves tokens: `run-quiet` cut a passing test run from 13,517 tokens to 26 (and the kit's own 41-test suite from 2,433 to 16 tokens, 99.3% saved), and a failing 400-test run with JS `Error:`/`TypeError:` failures from 7,651 tokens to 602 (92.1% saved) while preserving early error lines. Use the kit for its shared workflow, safety checks, and quiet runner savings on test-heavy tasks.

## Skills

| Skill | Use it to |
| :--- | :--- |
| `workflow-bootstrap` | Set up a new or existing project |
| `exploratory-interview` | Settle requirements with an HTML interview |
| `ui-option-picker` | Compare live design options before building |
| `ponytail-coder` | Write the smallest complete change, with tests |
| `git-autopilot` | Go from branch to pull request to cleanup |
| `pr-reviewer` | Review a change before a person does |
| `wiki-maintainer` | Keep `docs/wiki/` correct |
| `context-hygiene` | Search and run long tasks without filling the conversation |

## Changing the kit
Rules live in shared files. The parts specific to one tool are `.agents/hooks/lib/harness.mjs`, `scripts/lib/link-skills.mjs` and these configs: `.agents/hooks.json` (Antigravity), `.claude/settings.json` (Claude Code) and `.codex/` (Codex).

**Template repo rule:** This repository is a starter template. Keep `docs/wiki/` (including `decisions/_template.md`), `docs/raw/`, and `AGENTS.md` free of kit-specific ADRs, interview archives, project rules, or wiki entries. Record kit design changes in commits and pull requests instead.

After a change, run:
```bash
node --test .agents/tests/kit.test.mjs
```
