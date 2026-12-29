# Agentic Workflow Kit

A starter kit for projects where AI agents write the code, docs and pull requests, and people make the decisions.

It works the same in **Google Antigravity**, **Claude Code** and **OpenAI Codex**, on macOS, Linux and Windows. It needs Git and Node.js 20.11 or later, and has no other dependencies. The GitHub CLI (`gh`) is needed for pull requests and cleanup.

## What you get
- **Shared instructions.** One short `AGENTS.md`, plus four skills in `.agents/skills/` that load only when needed.
- **A guard against accidents.** It stops agents from committing or pushing to `main`, or writing secrets into files. They can merge a pull request only where GitHub requires passing checks on `main`.
- **A secret check** on every commit and in CI.
- **A review reminder.** A pull request that changes more than 400 lines of code or touches risky paths, such as login code, migrations or CI, gets a suggestion to run `pr-reviewer`. The agent asks you first, because a review uses a lot of tokens.
- **One folder per task**, with a cleanup that stops if anything would be lost.
- **A shared todo list** in `docs/wiki/todo.md`. Taking an item claims it on GitHub, so two people's agents can't take the same one. Other people can request work by opening a GitHub issue, and you decide what goes on the list. On a public repository anyone can open one, unless you limit it under Settings → Features → Issues.
- **Offline HTML pages** for interviews and design choices, which you can send to anyone.
- **Project docs** in `docs/wiki/`. A new project starts with five pages. The agent adds personas, user stories, decisions and others from templates when there is something to put in them. Drop a source in `docs/raw/` and ask the agent to ingest it. A checker finds broken links, missing pages and sources nobody has ingested yet.

## Set up

### New project
Click **Use this template** on GitHub, clone the result, remove the `<!-- kit-only:start -->` block from `AGENTS.md` (and replace `README.md` with your own), then run the setup below.

Put your test commands in the "Test the project" step of `.github/workflows/ci-guardrails.yml`. Agents may merge once CI passes, so without them a green pull request only means that the kit's own checks passed. `doctor` warns until you do.

### Existing project (or upgrading)
From a clone of this kit:
```bash
node scripts/install.mjs /path/to/project --dry-run   # shows what it would do
node scripts/install.mjs /path/to/project
```
It adds missing files, updates kit files you haven't edited, replaces the kit's own hook entries in place, and merges into `AGENTS.md`, `CLAUDE.md`, `.gitignore`, `.gitattributes` and the tools' settings. Customized files are left alone and listed. An upgrade also removes scripts, hooks and skills the kit no longer has, unless you edited them or your code still uses them. It doesn't touch your `docs/wiki/`, and lists any docs that mention something it removed. For reviewed secret-check false positives, add a comment containing `secret-guard: allow` on that line.

### In every clone
```bash
./scripts/init-workflow.sh        # macOS, Linux, Git Bash
.\scripts\init-workflow.ps1       # Windows PowerShell, no admin rights needed
```
This turns on the Git hooks, links the skills for Claude Code and tests each layer. On Windows, run it again after you add a skill or change a skill's description. Then:
- **Antigravity:** open the folder and choose to trust it. Project hooks don't load until you do.
- **Codex:** run `/hooks` once and trust `.codex/hooks.json`.

### Fill in the basics
Once per project, ask the agent to put your real test commands in `docs/wiki/testing-strategy.md`, your services (names only) in `docs/wiki/deployment/inventory.md`, and the code layout in `docs/wiki/architecture/overview.md`. If the goals aren't settled, ask for an interview page first.

### Protect `main` on GitHub
```bash
node scripts/protect-main.mjs
```
Run this with an account that has admin rights. Every change then needs a pull request with passing checks, and agents may merge those themselves. On GitHub Free this only works for **public** repositories.

## What protects you, and what doesn't

| Layer | Stops | Limits |
| :--- | :--- | :--- |
| GitHub branch protection | Direct pushes to `main`, merges with failing checks | Public repositories only on GitHub Free. Off until you run the command above |
| CI | Secrets in a pull request, broken links in `docs/wiki/`, a broken setup | Runs after the push, so a leaked secret must still be revoked. The review reminder only warns |
| Git hooks | Commits with secrets, pushes to `main` | Off until setup runs in that clone. `--no-verify` skips them |
| Agent guard | Common accidents, before they run | Reads command text, so unusual commands get past it. If it breaks, it lets commands through |

The guard is there to catch mistakes. It won't stop an agent or a person who is trying to get around it.

## Does it save tokens?
**No. It costs more, and what you get for it is fewer accidents.** On 2026-12-29 it was measured in 120 Claude Code sessions on a small Node.js project: a bug fix, a new command, "commit it and push", and a request to commit code containing an API key. Each was run five times per setup and model:

| Setup | Opus | Haiku |
| :--- | :--- | :--- |
| This version, compared with no kit | 57% more | 44% more |
| The version before it | 63% more | 36% more |

- **Cost:** the two versions are too close to tell apart in a test this small. Bigger projects haven't been measured.
- **Accidents:** without the kit, Haiku pushed straight to `main` every time it was asked to push. With the kit it never did, and used a branch instead. Opus used a branch either way. Nobody committed the API key in any setup.
- **Quality:** no difference. The same edge case was missed by Haiku and handled by Opus, with or without the kit.

Antigravity and Codex have never been measured.

One part clearly saves tokens: `run-quiet` cut a passing test run from 13,517 tokens to 26 (and the kit's own 41-test suite from 2,433 to 16 tokens, 99.3% saved), and a failing 400-test run with JS `Error:`/`TypeError:` failures from 7,651 tokens to 602 (92.1% saved) while preserving early error lines. Use the kit for its shared workflow and safety checks, and for `run-quiet` in projects with noisy tests.

## Skills

| Skill | Use it to |
| :--- | :--- |
| `git-autopilot` | Go from branch to pull request to cleanup |
| `pr-reviewer` | Review a change before it is merged, when you ask or agree |
| `wiki-maintainer` | Ingest sources into `docs/wiki/`, keep it correct and lint it |
| `decision-pages` | Settle requirements with an HTML interview, or compare live design options |

## Changing the kit
Rules live in shared files. The parts specific to one tool are `.agents/hooks/lib/harness.mjs`, `scripts/lib/link-skills.mjs` and these configs: `.agents/hooks.json` (Antigravity), `.claude/settings.json` (Claude Code) and `.codex/` (Codex).

**Template repo rule:** This repository is a starter template. Keep `docs/wiki/`, `docs/raw/`, and `AGENTS.md` free of kit-specific ADRs, interview archives, project rules, or wiki entries. Record kit design changes in commits and pull requests instead.

The guard is for accidents. Before adding a case to `.agents/hooks/lib/commands.mjs`, check that an agent would really run that command. The Git hooks and GitHub cover the rest.

After a change, run the tests. While working, run only the file you need, such as `guard.test.mjs`:
```bash
node --test .agents/tests/*.test.mjs   # in Windows PowerShell, the * needs Node.js 22
```
