---
name: wiki-maintainer
description: >-
  Maintain the ICM-structured LLM Wiki in docs/ using Karpathy's ingest/query/lint
  pattern and Google OKF v0.2 freshness metadata. Use when ingesting raw sources
  (interviews, specs, UI decisions), syncing docs on a PR, auditing doc health,
  or updating deployment/inventory.md. Do not use for writing application code.
license: MIT
compatibility: Antigravity (agy), Claude Code, OpenAI Codex
---

# Wiki Maintainer (ICM + LLM Wiki + OKF v0.2)

Keep `docs/` as a compounding, trustworthy, progressive-disclosure knowledge base owned by agents and audited deterministically.

## Core Invariants
1. **`docs/raw/` is strictly immutable:** Agents read raw inputs (interviews, transcripts, UI reviews, external specs) and NEVER overwrite them.
2. **One canonical home per fact:** Update the single canonical page and link to it; never copy-paste specs across pages.
3. **Progressive disclosure always:** Read `docs/CONTEXT.md` (L1) and `docs/wiki/index.md` FIRST, then open only the 1–3 pages required.
4. **OKF v0.2 frontmatter on every `docs/wiki/**/*.md` page:**
   ```yaml
   ---
   type: overview | todo | persona | story | requirement | nfr | architecture | adr | design | inventory | runbook | testing | debt | glossary
   status: draft | active | superseded | deprecated
   sources: ["raw/..."]
   verified: YYYY-MM-DD
   stale_after: 90d
   ---
   ```
5. **Zero secret values in `docs/wiki/deployment/inventory.md`:** Record service names, environments, URLs, secret **key names**, secret manager/vault paths, owners, and rotation cadence ONLY. Never paste real keys, passwords, tokens, or connection strings with credentials.
6. **ADRs are immutable once `active`:** Never silently rewrite an accepted ADR. Create a new `ADR-NNNN-*.md` and mark the old ADR `status: superseded` with a link forward.

## Operations

### 1. Ingest (New Raw Source → Compiled Wiki)
1. Confirm the raw artifact is saved in `docs/raw/<category>/`.
2. Read `docs/wiki/index.md` to identify every wiki page impacted (typically 2–8 pages).
3. Update each affected page, cite the raw file in `sources:`, bump `verified:` to today, and flag any contradiction with existing pages explicitly.
4. Update `docs/wiki/index.md` (1 concise line per page) and append a line to `docs/wiki/log.md`:
   `## [YYYY-MM-DD] ingest | <Source Title> -> updated <pages>`

### 2. PR Auto-Sync (Run Before Opening Any Code PR)
Check whether the code diff impacts any of the following and update in the same PR:
- New/changed env vars or cloud services → `docs/wiki/deployment/inventory.md`
- Schema / migration / endpoint changes → `docs/wiki/architecture/data-model.md`, `api-contracts.md`, `overview.md`
- Completed/new tasks or blockers → `docs/wiki/todo.md`
- Accepted user story or FR → `docs/wiki/user-stories/`, `functional-requirements.md`
- UI token or component change → `docs/wiki/design-system.md`
- Test/lint command change → `docs/wiki/testing-strategy.md`
- New `shortcut:` markers → run `./scripts/harvest-debt.sh` to refresh `docs/wiki/debt-ledger.md`
- Update `docs/wiki/index.md` and append `## [YYYY-MM-DD] sync | <PR/branch summary>` to `docs/wiki/log.md`.

### 3. Query (Index-First Synthesis)
1. Read `docs/wiki/index.md` first (never grep all docs blindly).
2. Open only the relevant pages + cited `docs/raw/` files if exact source precision is needed.
3. If the answer produces a valuable synthesis/comparison, file it back as a wiki page and register it in `index.md` + `log.md`.

### 4. Lint (Periodic / Pre-Release Health Audit)
1. Spawn an isolated subagent so audit noise stays out of the main thread.
2. Run deterministic script: `./scripts/wiki-lint.sh` (checks OKF frontmatter, broken relative links, unlisted pages missing from `index.md`, expired `stale_after` dates, and secret patterns in `inventory.md`).
3. Perform semantic check for contradictions between code/ADRs/specs and orphan concepts.
4. Append `## [YYYY-MM-DD] lint | <findings summary>` to `docs/wiki/log.md` and report fixes or open questions.

## Completion Audit
- [ ] `./scripts/wiki-lint.sh` exits `0`.
- [ ] Every modified/added page has valid OKF v0.2 frontmatter and appears in `docs/wiki/index.md`.
- [ ] `docs/wiki/log.md` has a chronological entry for the operation.
- [ ] `docs/wiki/deployment/inventory.md` contains zero secret values.
