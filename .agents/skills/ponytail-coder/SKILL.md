---
name: ponytail-coder
description: Make the smallest complete code change, with tests. Use when writing, fixing or refactoring code.
license: MIT
---

# Ponytail coder

Solve the **complete** task with the smallest clear diff that preserves security, correctness, accessibility, and existing structure.

## Before writing
1. Open only the 1–3 wiki pages the task needs (such as `docs/wiki/architecture/overview.md`, `testing-strategy.md`, `non-functional-requirements.md` or the target story). Skip `todo.md` and `log.md` unless relevant.
2. Locate touched symbols via `context-hygiene` (names → `rg -l` → `rg -n` → bounded reads).
3. Find every caller, test, fixture, config, export, migration, and wiki page affected. For bugs, fix the root cause once in shared code.
4. If a required input is missing or a placeholder, stop and ask. Never invent schema fields, API members or citations.

## Minimalism ladder (stop at the first rung that fully solves the task)
1. **Skip unrequested work:** no speculative flags, abstractions, or "for later" hooks; note what you skipped in one line.
2. **Reuse codebase primitives:** existing helpers, services, and house UI components.
3. **Use stdlib / platform features** (house UI components beat raw native widgets).
4. **Use existing dependencies:** never add a dependency for a few lines of code.
5. **Prefer clarity over golf:** concise, readable code; deletion beats addition.

## Never cut
- Trust-boundary validation (user input, webhooks, external APIs, auth/authz).
- Error handling preventing silent data loss or corruption.
- Security controls (injection, path traversal, SSRF, secrets, rate limits).
- Accessibility (semantic HTML, keyboard focus, contrast >= 4.5:1, >= 12px text).
- Explicit requirements and edge cases.

## Verify & hand off
1. Ship a focused, behavior-asserting test for every new non-trivial branch, loop, parser, financial calc, or security check.
2. Run verification via `node scripts/run-quiet.mjs <label> -- <cmd>`; inspect logs only on failure. Targeted tests are enough for small, scoped edits; run the full suite for shared code, cross-cutting changes, security boundaries, and before a PR.
3. Mark deliberate scaling/behavioral shortcuts with one line: `// shortcut: <limit>, <when to upgrade>`. Comment *why*, not *what*.
4. Sync affected `docs/wiki/` pages (including `deployment/inventory.md` names only) if needed.
5. End your reply with: **Skipped / not checked** (with counts, such as "2 tests skipped") and **Risks / `shortcut:` added**.
