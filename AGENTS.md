# Project instructions

These apply in every tool (Antigravity, Claude Code, Codex).

## Rules
- **`main` belongs to people.** Work on a branch and open a pull request. Never push to `main` or merge.
- **Read before you write.** Check callers and tests, then make the smallest change that fully solves the task. Never cut validation, error handling, security or accessibility to make it smaller.
- **Test logic that can break.** End your reply with what you didn't check.
- **Never write secret values** anywhere in the repo. `docs/wiki/deployment/inventory.md` lists names only.
- **Never discard unsaved work** or use a `--force` option unless the user agrees to lose what is listed.
- **Load only what you need.** Search first, then read the lines that matter. Skip lockfiles, build output and `docs/raw/`.
- **Subagents are for big or noisy work**, such as searching many files or independent review. Do the rest yourself.

## Commands
- Tests, builds and other noisy commands: `node scripts/run-quiet.mjs <label> -- <command>`
- Start a branch: `node scripts/worktree.mjs new <type>/<slug>`. After the merge: `node scripts/worktree.mjs cleanup <branch>`
- Check the docs: `node scripts/wiki-lint.mjs`. Check the setup: `node scripts/doctor.mjs`

## Where things are
- `docs/wiki/index.md`: what is documented. Open it when you need project background, not for every task.
- `docs/wiki/testing-strategy.md`: this project's test commands.
- `docs/wiki/todo.md`: current work.

<!-- kit-only:start -->
## Template repo rule (remove in projects created from this template)
- While this repository is the `agentic-workflow-kit` template, keep `docs/wiki/` (including `decisions/`), `docs/raw/`, and `AGENTS.md` as blank starter templates. Do not add kit-specific ADRs, rules, interview archives, or project wiki files.
<!-- kit-only:end -->
