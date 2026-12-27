---
type: adr
status: active
sources: ["raw/interviews/2026-12-27-kit-audit-decisions/responses/all-owner.md"]
verified: 2026-12-27
stale_after: 365d
---

# ADR-0002: Decisions after the kit audit

- **Date:** 2026-12-27
- **Changes:** parts of [ADR-0001](./ADR-0001-agentic-workflow.md), listed below. The rest of it still applies.

## Context
An audit on 2026-12-27 tested the kit end to end. It cost 10-51% more than using no kit on short tasks, some safety layers failed silently, and the guard blocked the kit's own worktree steps. The kit is for the owner and a small team, mostly in Antigravity, with Claude Code and Windows alongside.

## Decision
1. **Works the same in every tool.** Rules live in `AGENTS.md`, `.agents/` and `scripts/*.mjs`. Only `.agents/hooks/lib/harness.mjs` and the small config files know about a specific tool. Check Antigravity first.
2. **The agent guard catches accidents.** It is not a security boundary, and the docs say so. Branch protection on GitHub is what enforces the rule on `main`, which on GitHub Free means the repository has to be public.
3. **No required approval count.** GitHub doesn't let you approve your own pull request, and agents open them under their user's account. Pull requests and passing checks are required, for admins too.
4. **RTK is not part of the kit** (replaces ADR-0001, decision 5). Its rewrites skipped approval prompts.
5. **About 1,000 tokens load into every session.** Everything else is read when needed.
6. **Subagents only for big or noisy work** (replaces "mandatory" in ADR-0001, decision 5).
7. **One review round by default, up to three for risky changes** (replaces 3-5 rounds in ADR-0001, decision 3).
8. **Cleanup stops and lists what would be lost.** `--force-abandon` needs the user's agreement.
9. **The installer merges and never replaces files.**
10. **The README states only measured results.**

## Consequences
- An agent that tries to get around the guard can. Until branch protection is on, `main` relies on local hooks.
- The owner can merge their own pull requests once checks pass.
