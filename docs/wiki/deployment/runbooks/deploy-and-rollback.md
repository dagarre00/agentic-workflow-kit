---
type: runbook
status: active
sources: []
verified: 2026-12-27
stale_after: 90d
---

# Runbook: Deploy & Rollback

## Pre-Deploy Checklist
- [ ] All required CI checks and `node scripts/wiki-lint.mjs` pass on the PR.
- [ ] Fresh-context adversarial review (`pr-reviewer`) returned `APPROVED_FOR_HUMAN`.
- [ ] Human reviewed and squash-merged the PR into `main`.
- [ ] Every new secret/env var is registered in [inventory.md](../inventory.md) and provisioned in the target vault.

## Deploy Steps
1. Verify clean `main` commit (`git pull --ff-only origin main`).
2. Run database migrations (expand-first, backward-compatible).
3. Trigger production deployment pipeline / release tag.
4. Run post-deploy smoke checks (health endpoint, auth path, critical write/read flow).

## Rollback Procedure
1. Immediately re-point traffic to the previous healthy revision / image tag.
2. Do NOT run destructive down-migrations blindly; verify backward compatibility first.
3. Open an incident/fix branch via `node scripts/worktree.mjs new fix/rollback-<slug>` and log root cause in [log.md](../../log.md).
