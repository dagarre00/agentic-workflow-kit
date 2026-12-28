---
name: wiki-sync
description: Read, update, or lint the progressive-disclosure docs in docs/wiki/ when durable project facts change.
license: MIT
---

# Wiki sync

Keep `docs/wiki/` small, accurate, and fast to navigate so agents read 1–2 targeted pages instead of scanning the codebase.

## Rules
1. **Start at `docs/wiki/index.md`:** Open only the 1–2 pages needed for the task.
2. **Update only when durable facts change:**
   - Module paths, entry points, schema, or API contracts → `docs/wiki/architecture.md`
   - Targeted or full test/lint/build commands → `docs/wiki/commands.md`
   - User roles or acceptance criteria → `docs/wiki/user-stories.md`
   - Security/reliability/a11y rules or settled technical choices → `docs/wiki/invariants.md`
   - Services, env var/secret names (**zero values**), or deploy steps → `docs/wiki/deployment.md`
3. **Do not touch docs for routine edits** (parameter tweaks, internal refactors, or bugfixes that preserve contracts).
4. **Split only when needed:** Keep pages under ~200 lines. When a section outgrows that (e.g. `data-model.md`, `api-contracts.md`, `decisions/ADR-NNNN-<slug>.md`, `user-stories/<slug>.md`), split it into a subpage and add a 1-line link in `docs/wiki/index.md`.
5. **Verify after doc edits:** Run `node scripts/wiki-lint.mjs` (checks broken links, orphan pages, secrets, and >250-line pages).
