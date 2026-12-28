# Deployment & Secret Names

> **NAMES ONLY — ZERO VALUES.** Automated hooks and CI block raw credentials in this file.

## Services
| Service | Provider | Environments | Notes / Owner |
| :--- | :--- | :--- | :--- |
| Source & CI | GitHub | All | Engineering |
| *(App / DB)* | *(Add when provisioned)* | `staging`, `prod` | — |

## Required Environment Variables & Secrets (Names Only)
| Name | Required In | Stored In (Vault / Manager) | Notes |
| :--- | :--- | :--- | :--- |
| *(e.g. `DATABASE_URL`)* | `staging`, `prod` | GitHub Secrets / Secret Manager | Pooled TLS URL |

## Release & Rollback
1. Merge a human-approved PR with passing CI into `main`.
2. Apply backward-compatible migrations before rolling out new code.
3. On incident, re-point traffic to the previous healthy build; do not run destructive down-migrations blindly.
