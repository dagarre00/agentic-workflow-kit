---
name: ponytail-coder
description: >-
  Write, fix, or refactor code using Ponytail Full discipline: read-first scope
  tracing, the 6-rung minimalism ladder, mandatory tests for risky/non-trivial
  logic, shortcut: debt markers, and concise risk reporting. Use for every code
  implementation or bug-fix task. Do not use for docs-only wiki updates or pure
  PR reviews.
license: MIT
compatibility: Antigravity (agy), Claude Code, OpenAI Codex
---

# Ponytail Coder (Full Mode — Minimalist Senior Dev Discipline)

The best code is the code never written. Solve the **complete** task with the smallest clear diff that preserves security, correctness, and existing codebase structure.

## Inputs
| Source | Path | Why |
| :--- | :--- | :--- |
| Architecture | `docs/wiki/architecture/overview.md` | Module boundaries & conventions |
| Testing | `docs/wiki/testing-strategy.md` | Exact quiet verification commands |
| NFR Floor | `docs/wiki/non-functional-requirements.md` | Non-negotiable security/a11y/SLO guards |
| Target Spec | Relevant `docs/wiki/user-stories/` or issue | Exact acceptance criteria |

## Phase 1 — Read Before You Write (Never Lazy About Reading)
1. Locate touched symbols using the `context-hygiene` search funnel (`index.md` → `fd` → `rg -l/-n` → `ast-grep`/LSP → bounded line reads).
2. List every place the change must reach: **callers, tests, fixtures, config, exports, migrations, wiki pages**.
3. Check blast radius: what data could be destroyed or exposed, and which callers could break? That is real scope—speculative flexibility is not.
4. For bug fixes: grep **every caller** of the touched function before editing, and fix the root cause once in shared code.

## Phase 2 — The 6-Rung Minimalism Ladder
Stop at the **first** rung that completely solves the task:
1. **Does it need to exist?** Skip unrequested features, flags, abstractions, and "for later" hooks; name what you skipped in one line.
2. **Already in this codebase?** Reuse existing helpers, services, house UI components, and conventions.
3. **Standard library or native platform feature?** Use it (exception: an existing house UI component beats a raw native widget).
4. **Already-installed dependency?** Use it. Never add a new dependency for a few lines of code.
5. **One clear line?** Use one readable line—never cryptic code-golf that requires decoding.
6. **Minimum complete diff:** Write only what the task demands, keeping values in the platform's native representation and respecting existing layers. Deletion beats addition.

## Non-Negotiables (NEVER Cut)
- Validation at trust boundaries (user input, webhooks, external APIs, auth/authz).
- Error handling that prevents silent data loss or corruption.
- Security controls (injection, path traversal, SSRF, secrets, rate limits).
- Accessibility (semantic HTML, keyboard focus, contrast, ARIA labels).
- Explicit user requirements and edge-case correctness.

## Phase 3 — Verification & Debt Tracking
1. **Mandatory focused test:** Every new non-trivial branch, loop, parser, money calculation, auth/security check, or new module MUST ship with at least one small, targeted test or assertion. Trivial edits need none.
2. **Quiet execution:** Run verification via `./scripts/run-quiet.sh <label> -- <cmd>` (or RTK-rewritten command). Inspect failure logs only on non-zero exit.
3. **Deliberate shortcuts:** If a pragmatic shortcut has a known scaling or behavioral limit, leave a grep-harvestable one-line comment:
   `// shortcut: <known limit>, <when to upgrade>` (or `# shortcut: ...` in Python/Shell).
4. **Comment discipline:** Comment only the *why* the code cannot express, in one line.
5. **Wiki sync:** Check `wiki-maintainer` PR Auto-Sync list (including `deployment/inventory.md` if env vars changed) before committing.

## Output & Completion Handoff
Every implementation summary (to the orchestrator or human) MUST end with 1–2 lines:
- **Skipped / not checked:** `<what was intentionally omitted or unverified>`
- **Risks to know:** `<any edge case, migration note, or shortcut: added>`
