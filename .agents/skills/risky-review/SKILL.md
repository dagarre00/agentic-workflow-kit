---
name: risky-review
description: Opt-in fresh-context review for Tier 3 high-risk changes (auth, payments, migrations, security, public APIs, infra) or when explicitly requested.
license: MIT
---

# Risky-change review (opt-in)

Use **only** for Tier 3 high-risk changes or when the user explicitly asks for an independent review. Do **not** run on Tier 1 trivial changes or routine Tier 2 changes.

Run in a fresh subagent (or fresh chat) so author bias does not carry over.

## Inputs
- Diff: `git diff origin/main...HEAD` (or `gh pr diff <num>`)
- Bounded reads of touched files and direct callers only
- `docs/wiki/invariants.md` (if present)

## Focus (real risk only—zero style nits)
1. **Correctness & data loss:** Off-by-ones, null/empty paths, race conditions, partial writes, broken callers/exports.
2. **Security & trust boundaries:** Authz/authn bypass, injection, path traversal, SSRF/XSS, unvalidated external input, leaked secrets or raw values in `docs/wiki/deployment.md`.
3. **Production impact:** Unbounded queries/loops, missing timeouts/pagination, unsafe migrations.
4. **Risky-path tests:** Non-trivial branches, parsers, money, or security checks must have behavior-asserting tests.

## Output (< 30 lines)
For each real issue:
- **Severity:** `CRITICAL` (security/data-loss/crash) | `MAJOR` (bug/contract break/missing risky-path test)
- **Location:** `path:L10-L20`
- **Issue & minimal fix:** 1–2 concise sentences.

End with a verdict:
- **`APPROVED_FOR_HUMAN`** — zero `CRITICAL`/`MAJOR` findings.
- **`CHANGES_REQUESTED`** — numbered findings list. Re-run at most **1 more round** (2 total) if fixes touch high-risk logic.
- **`ESCALATE_TO_HUMAN`** — unresolved trade-off after round 2.

Never merge the PR.
