---
name: wiki-maintainer
description: Update, query or check the docs in docs/wiki. Use when facts, services or decisions change.
license: MIT
---

# Wiki maintainer

Keep `docs/` a progressive-disclosure knowledge base verified by `node scripts/wiki-lint.mjs`.

## Invariants
1. **Template repo guard:** While working inside `agentic-workflow-kit` itself (before cloning into a real project), keep `docs/wiki/` (including `decisions/`) and `docs/raw/` as blank starter templates—do not add kit-specific ADRs, rules, or wiki entries.
2. **`docs/raw/` is immutable:** never edit or delete archived raw files.
3. **One canonical home per fact:** update one page and link to it; read `docs/wiki/index.md` first and open only 1–3 needed pages.
4. **OKF v0.2 frontmatter** on every `docs/wiki/**/*.md` page:
   `type`, `status` (`draft|active|superseded|deprecated`), `sources: ["raw/..."]`, `verified: YYYY-MM-DD`, `stale_after: 90d`.
5. **Zero secret values in `docs/wiki/deployment/inventory.md`:** list names, environments, vault paths, owners, and rotation only.
6. **Immutable active ADRs:** never rewrite an accepted ADR; add `ADR-NNNN-<slug>.md` and mark the old one `status: superseded` with a forward link.
7. **Evidence only:** cite only standards and sources present in the codebase or `docs/raw/`. Mark example placeholders clearly so nobody copies them verbatim into a real spec.

## Operations
- **Ingest raw source:** verify file in `docs/raw/<category>/` → update impacted `docs/wiki/` pages citing `sources:` and today's `verified:` → update `index.md` → append `## [YYYY-MM-DD] ingest | <title> -> <pages>` to `log.md`.
- **PR auto-sync:** in the same PR, update any affected page:
  - Env vars/services → `deployment/inventory.md` (names only)
  - Schema/endpoints → `architecture/data-model.md`, `api-contracts.md`, `overview.md`
  - Tasks/blockers → `todo.md` · FRs/stories → `functional-requirements.md`, `user-stories/`
  - UI tokens/components → `design-system.md` · Test commands → `testing-strategy.md`
  - New `shortcut:` comments → run `node scripts/harvest-debt.mjs`
  - Update `index.md` and append `## [YYYY-MM-DD] sync | <summary>` to `log.md`.
- **Query:** open `docs/wiki/index.md` first, read only the relevant pages/raw sources, and file reusable syntheses back to the wiki.
- **Lint:** run `node scripts/wiki-lint.mjs` (exits `0`), check for semantic contradictions, and log `## [YYYY-MM-DD] lint | <summary>`.
