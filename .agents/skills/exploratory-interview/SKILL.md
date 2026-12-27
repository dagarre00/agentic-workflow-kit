---
name: exploratory-interview
description: Build an offline HTML interview to settle requirements, or process its answers. Use for new projects, big features or unclear goals.
license: MIT
---

# Exploratory interview

Build a single-file offline HTML interview to align stakeholders, then compile returned answers into `docs/wiki/`.

## Inputs
- Template: `resources/interview-template.html` (zero-CDN, role filter, JSON/MD export, Team Merge Lab).
- Catalog: `docs/wiki/index.md` (avoid re-asking settled facts).
- Archive: `docs/raw/interviews/` (immutable raw files; **keep empty while this repo is the `agentic-workflow-kit` template**).

## Mode A — Generate an interview
1. Read `docs/wiki/index.md` and only relevant specs/ADRs.
2. Write 6–12 high-leverage questions tagged by role (`all`, `pm`, `tech-lead`, `design`, `devops-sec`, `qa`, `client`), each with:
   - Concrete option cards (`(Recommended)` first with trade-off rationale), optional evidence/context note, single vs. multi-select, and free-text notes.
   - A unique interview `id` (browser auto-save keys on it; "Fill Unanswered" never overwrites chosen answers).
3. Start from `resources/interview-template.html` (zero external URLs/CDNs, works offline). Save to `docs/raw/interviews/YYYY-MM-DD-<slug>.html` (in template-only repos, emit only an artifact or chat file instead).
4. **Share cleanly across tools:**
   - Always link the canonical repo path (when in a project repo).
   - **Antigravity:** also emit a user-facing `.html` artifact copy in the artifact directory.
   - **Claude Code / Codex:** provide the repo file path and offer local open if asked.
   - **External sharing:** send the single `.html` file via Slack/email/Drive (default, private). Publish publicly only after explicit user confirmation that there are zero secrets.

## Mode B — Ingest & merge answers
1. Save returned JSON/MD verbatim under `docs/raw/interviews/YYYY-MM-DD-<slug>/responses/<role>-<name>.json`. Never edit raw files.
2. Compare roles per question:
   - **Consensus:** compile into `docs/wiki/`.
   - **Conflict:** present a side-by-side trade-off table with a recommended resolution for human sign-off *before* updating requirements or ADRs.
3. Update affected `docs/wiki/` pages via `wiki-maintainer` citing `sources: ["raw/interviews/..."]`, then run `node scripts/wiki-lint.mjs`.
