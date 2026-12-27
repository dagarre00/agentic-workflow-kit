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
Click **Use this template** on GitHub, clone the result, then run the setup below.

### Existing project
From a clone of this kit:
```bash
node scripts/install.mjs /path/to/project --dry-run   # shows what it would do
node scripts/install.mjs /path/to/project
```
It adds missing files and merges into `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.gitattributes` and the tools' settings. It never replaces a file you have, and lists any it left alone.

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

Every setup completed the tasks, so the extra cost bought no better results on them. Since then, the text loaded into every session has been cut from about 2,900 tokens to about 900 (measured with Claude). That comparison hasn't been repeated, and nothing has been measured in Antigravity or Codex.

One part does save tokens: `run-quiet` cut a passing test run from 13,517 tokens to 26, and a failing one from 13,772 to 484. Use the kit for its shared workflow and safety checks.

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
Rules live in shared files. The parts specific to one tool are `.agents/hooks/lib/harness.mjs`, `scripts/lib/link-skills.mjs` and these configs: `.agents/hooks.json` (Antigravity), `.claude/settings.json` (Claude Code) and `.codex/` (Codex). After a change, run:
```bash
node --test .agents/tests/kit.test.mjs
```
The reasons behind the current design are in [ADR-0002](docs/wiki/decisions/ADR-0002-kit-audit-decisions.md).
