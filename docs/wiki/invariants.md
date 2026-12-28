# Invariants & Settled Decisions

> Short list of non-negotiables that must never be cut for brevity, plus settled technical choices so agents do not re-litigate them. Move complex decisions to `docs/wiki/decisions/ADR-NNNN-<slug>.md` only when needed.

## Non-Negotiable Quality Floor
- **Trust boundaries:** Validate external inputs (HTTP, webhooks, CLI args, uploads) and enforce auth/authz checks (deny by default).
- **Data integrity:** Never swallow errors that cause silent data loss or partial writes; use timeouts on outbound calls and idempotency on mutating retries.
- **Secrets:** Never commit or write raw secret values anywhere in the repo (including [deployment.md](./deployment.md)).
- **Accessibility (UI):** Semantic HTML, keyboard navigation, visible focus rings, contrast >= 4.5:1, and `>= 12px` minimum font size.

## Settled Decisions
| ID | Decision | Rationale |
| :--- | :--- | :--- |
| *(e.g. `D-001`)* | *(Add durable tech choices here)* | — |
