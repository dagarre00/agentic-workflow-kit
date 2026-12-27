---
type: architecture
status: draft
sources: []
verified: 2026-12-27
stale_after: 90d
---

# Architecture Overview

> Keep under 200 lines. Link deeper details to [data-model.md](./data-model.md), [api-contracts.md](./api-contracts.md), and [decisions/ADR-0001-agentic-workflow.md](../decisions/ADR-0001-agentic-workflow.md).

## System Boundaries & Modules
```mermaid
flowchart LR
  Client["Web / Client UI"] --> API["Backend API"]
  API --> DB["Primary Datastore"]
```

## Directory Ownership Map
| Path | Responsibility | Key Entry Points |
| :--- | :--- | :--- |
| *(Populate during bootstrap)* | — | — |
