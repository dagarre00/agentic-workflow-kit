---
name: workflow-bootstrap
description: Set up this workflow in a new or existing project.
license: MIT
---

# Workflow bootstrap

1. **Get the files in place.**
   - New project: create it from the template on GitHub, remove the `<!-- kit-only:start -->` ... `<!-- kit-only:end -->` block from `AGENTS.md`, and replace `README.md` with your project's own.
   - Existing project (or upgrading): from a clone of the kit, run `node scripts/install.mjs <project> --dry-run`, show the user the result, then run it without `--dry-run`. It updates unedited kit files, merges shared configs, and lists any customized files it left alone.
2. **Set up the clone.** Run `./scripts/init-workflow.sh`, or `.\scripts\init-workflow.ps1` on Windows. Everyone does this once per clone. Fix anything `doctor` reports.
3. **Load the hooks.** In Antigravity, the user has to trust the folder first. In Codex, they run `/hooks` once.
4. **Protect `main`.** Ask someone with admin rights to run `node scripts/protect-main.mjs`. On GitHub Free this needs a public repository. Before a private one goes public, check its whole history for secrets, and let the user make the change.
5. **Fill in the basics.** If `docs/wiki/architecture/overview.md` still has placeholders, use `exploratory-interview`. Put the real test commands in `docs/wiki/testing-strategy.md` (**both** a fast single-file command and the full suite, each wrapped in `run-quiet.mjs`), and service names (never values) in `docs/wiki/deployment/inventory.md`.
6. **Record it** in `docs/wiki/log.md`, then run `node scripts/wiki-lint.mjs`.
