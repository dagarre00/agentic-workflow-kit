---
name: pr-reviewer
description: Review a branch or pull request for bugs, security problems and missing tests. Use before a person reviews it.
license: MIT
---

# Independent PR Reviewer (Fresh-Context Adversarial Loop)

Run this in a fresh subagent if your tool has them, so the author's reasoning doesn't influence the review. Otherwise start a new conversation. Review like the senior engineer who gets paged at 3 AM when this ships.

## Inputs
| Source | Path / Command | Why |
| :--- | :--- | :--- |
| Diff & PR | `git diff origin/main...HEAD` or `gh pr diff <num>` | Exact changed lines |
| Full Touched Context | Touched files + direct callers (bounded reads) | Diff-only reviews miss caller/state bugs |
| NFR Floor | `docs/wiki/non-functional-requirements.md` | Security, auth, SLO, a11y constraints |
| Prior Rejections | Rejected findings list from earlier rounds (if round > 1) | Never re-raise validly rejected nits |

## Review Checklist (Read Touched Code, Not Just the Diff)

1. **Correctness & Edge Cases:** Off-by-ones, null/empty handling, race conditions, partial failure / data corruption, broken callers or exports.
2. **Security & Trust Boundaries:** Authz/authn bypass, SQL/command/template injection, path traversal, SSRF, XSS, unvalidated external input, leaked secrets or raw values in `docs/wiki/deployment/inventory.md`.
3. **Real Load & Performance:** Unbounded queries/loops, N+1 calls, missing timeouts/pagination, memory growth, blocking I/O on hot paths.
4. **Test Coverage (Ponytail Rule):** Every new non-trivial branch, loop, parser, money, or security path MUST have a focused test that actually asserts behavior (not tautological mocks).
5. **Ponytail Bloat Check:** Flag speculative abstractions, unused config flags, unneeded new dependencies, duplicated helpers, or code that could be replaced by an existing codebase/stdlib primitive.
6. **Wiki & Ops Sync:** If env vars, services, DB schema, API contracts, or tasks changed, verify `docs/wiki/deployment/inventory.md`, `architecture/`, `todo.md`, `index.md`, and `log.md` were updated and `node scripts/wiki-lint.mjs` passes.

## Finding Format (Required for Every Finding)
Report ONLY real, actionable issues—zero style nitpicking or praise filler. For each finding:
- **Severity:** `CRITICAL` (security/data-loss/crash) | `MAJOR` (bug/missing risky-logic test/contract break) | `CUT` (unnecessary code/bloat)
- **Location:** `path/to/file:L42-L58`
- **What the code does:** 1 sentence.
- **What goes wrong:** Concrete failure mode.
- **How to fix:** Minimal fix (following Ponytail ladder).
- **If ignored:** Real user/ops impact.

## Rounds: one by default, three at most
- **Zero `CRITICAL`, `MAJOR`, or `CUT` findings →** Emit verdict **`APPROVED_FOR_HUMAN`** so the author can tell the user it is ready.
- **Findings remain →** Emit verdict **`CHANGES_REQUESTED`** with the numbered list. Return a compact brief (<30 lines when summarizing back to the orchestrator).
- **Still unresolved after round 3 →** Emit **`ESCALATE_TO_HUMAN`** summarizing the unresolved trade-off neutrally.
- **Another round is worth it only** for risky changes (login, payments, stored data, security, public APIs, deployment) or after a `CRITICAL` or `MAJOR` finding.
- **Never merge the PR.** Final merge on `main` always belongs to the human.
