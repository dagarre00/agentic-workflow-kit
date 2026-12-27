---
type: index
status: active
sources: []
verified: 2026-12-27
stale_after: 30d
---

# Project Wiki Index (Progressive Disclosure Catalog)

> Open only the 1–3 pages you need. Keep one concise line per page.

## Execution & Governance
- [todo.md](./todo.md) — Prioritized backlog, active worktree branches/PRs, milestones, and blockers.
- [log.md](./log.md) — Chronological append-only diary of wiki ingests, PR syncs, decisions, and lint passes.
- [debt-ledger.md](./debt-ledger.md) — Auto-harvested Ponytail `shortcut:` comments and upgrade triggers.
- [glossary.md](./glossary.md) — Canonical domain terms so code, APIs, and UI share one vocabulary.

## Product & UX
- [personas/_template.md](./personas/_template.md) — Reusable persona template (replace/add project personas here).
- [user-stories/_template.md](./user-stories/_template.md) — Reusable user story template linked to personas, FRs, and PRs.
- [functional-requirements.md](./functional-requirements.md) — Numbered `FR-NNN` functional requirements traceable to tests.
- [non-functional-requirements.md](./non-functional-requirements.md) — Security, auth boundaries, SLOs, performance, and accessibility floor.
- [design-system.md](./design-system.md) — Visual tokens, typography, house components, and recorded HTML UI Option Picker choices.

## Architecture & Decisions
- [architecture/overview.md](./architecture/overview.md) — System context, module boundaries, and high-level data flow.
- [architecture/data-model.md](./architecture/data-model.md) — Persistent entities, schema invariants, and migration rules.
- [architecture/api-contracts.md](./architecture/api-contracts.md) — External/internal API schemas, error contracts, and trust boundaries.
- [decisions/ADR-0001-agentic-workflow.md](./decisions/ADR-0001-agentic-workflow.md) — Baseline ADR adopting ICM + LLM Wiki, Ponytail Full, and multi-harness SSoT.
- [decisions/ADR-0002-kit-audit-decisions.md](./decisions/ADR-0002-kit-audit-decisions.md) — What changed after the audit: honest guard, no RTK, smaller always-on text, fewer subagents and review rounds.

## Deployment & Verification
- [deployment/inventory.md](./deployment/inventory.md) — Active cloud services, environments, and required secret **names/vaults/owners ONLY (zero values)**.
- [deployment/runbooks/deploy-and-rollback.md](./deployment/runbooks/deploy-and-rollback.md) — Standard release preflight, deploy steps, verification, and rollback checklist.
- [testing-strategy.md](./testing-strategy.md) — Quiet test/lint/typecheck commands, test pyramid, and CI verification matrix.
