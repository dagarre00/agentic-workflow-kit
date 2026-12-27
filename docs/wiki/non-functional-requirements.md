---
type: nfr
status: active
sources: []
verified: 2026-12-27
stale_after: 90d
---

# Non-Functional Requirements (Quality Floor)

> **Ponytail Rule:** Nothing in this file may ever be cut for brevity.

## Security & Trust Boundaries
- Validate and sanitize all external inputs at system boundaries (HTTP handlers, webhooks, CLI args, file uploads).
- Enforce authentication & authorization checks on every protected route/query (deny by default).
- Never log, commit, or store raw credentials in repository files or [deployment/inventory.md](./deployment/inventory.md).

## Reliability & Data Integrity
- Never swallow errors that could cause silent data loss or partial writes.
- Use explicit timeouts on all outbound network calls and idempotency keys on state-mutating webhooks/payments.

## Performance & Cost Ceilings
- *(Define p95 API latency, page load budget, and external API rate/cost limits per project.)*

## Accessibility (UI)
- Semantic HTML landmarks, keyboard navigable controls, visible focus rings, >= 4.5:1 text contrast, and `>= 12px` minimum font size.
