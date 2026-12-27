---
type: architecture
status: draft
sources: []
verified: 2026-12-27
stale_after: 90d
---

# Data Model & Persistence Invariants

## Core Entities
| Entity | Storage | Primary Key | Key Invariants |
| :--- | :--- | :--- | :--- |
| *(Define after discovery)* | — | — | — |

## Migration Policy
- All schema changes must be forward-only, backward-compatible during rollout (expand-and-contract), and paired with rollback notes in [deploy-and-rollback.md](../deployment/runbooks/deploy-and-rollback.md).
