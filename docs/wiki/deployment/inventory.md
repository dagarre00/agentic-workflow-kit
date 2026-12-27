---
type: inventory
status: active
sources: []
verified: 2026-12-27
stale_after: 30d
---

# Deployment Services & Secrets Inventory

> **CRITICAL SECURITY RULE:** NEVER write actual API keys, passwords, tokens, or connection strings with credentials in this file. List **secret NAMES, environments, secret manager/vault paths, owners, and rotation policies ONLY**. Automated `PreToolUse` and `pre-commit` hooks block any raw secret values here.

## Active Cloud & Hosting Services
| Service | Provider | Environment(s) | Endpoint / Dashboard URL | Purpose | Owner |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Source & CI | GitHub (Free) | All | `https://github.com/<owner>/<repo>` | VCS, PR reviews, Actions CI | Engineering |
| *(App Host)* | *(e.g., Cloud Run / Vercel)* | `staging`, `prod` | `—` | Web / API runtime | Engineering |
| *(Database)* | *(e.g., Postgres / Firestore)* | `staging`, `prod` | `—` | Primary datastore | Engineering |

## Required Secrets & Environment Variables (NAMES ONLY — ZERO VALUES)
| Env Var / Secret Name | Required In | Stored In (Vault / Manager) | Provisioned By | Rotation Cadence | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `DATABASE_URL` | `staging`, `prod` | GitHub Secrets / Cloud Secret Manager | DevOps | 90d | Pooled TLS connection string |
| *(Add every required secret name here before deploy)* | — | — | — | — | — |

## Environments & Promotion Flow
1. **Local:** `.env` (gitignored, copied from `.env.example` containing placeholder keys only).
2. **Staging / Preview:** Deployed from PRs or `main` smoke pipeline.
3. **Production:** Deployed strictly from human-approved `main` commits per [deploy-and-rollback.md](./runbooks/deploy-and-rollback.md).
