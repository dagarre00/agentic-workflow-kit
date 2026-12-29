---
type: architecture
status: draft
sources: []
---

# Architecture Overview

> Keep under 200 lines. When a section outgrows this page, move it to its own page and link it here.

## System Boundaries & Modules
```mermaid
flowchart LR
  Client["Web / Client UI"] --> API["Backend API"]
  API --> DB["Primary Datastore"]
```

## Directory Ownership Map
| Path | Responsibility | Key Entry Points |
| :--- | :--- | :--- |
| *(Fill in during setup)* | — | — |

## Data model
| Entity | Storage | Primary Key | Rules that must always hold |
| :--- | :--- | :--- | :--- |
| *(Define after discovery)* | — | — | — |

Schema changes stay backward-compatible during rollout: add first, remove later.

## APIs
| Method & Path | Auth Required | Request | Response / Errors |
| :--- | :--- | :--- | :--- |
| *(Define per feature)* | — | — | — |

Errors return a structured code, never a stack trace or a secret.
