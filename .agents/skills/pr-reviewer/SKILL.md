---
name: pr-reviewer
description: Review a branch or pull request for bugs, security problems and missing tests. Use only when the user asks for a review or agrees to one.
license: MIT
---

# Pull request reviewer

Run this in a fresh subagent if your tool has them, otherwise in a new conversation, so the author's reasoning doesn't influence you.

## Read
- The diff: `git diff origin/main...HEAD` or `gh pr diff <num>`
- The touched code and its direct callers. A diff alone hides broken callers.
- `docs/wiki/non-functional-requirements.md`
- In round 2, the findings from round 1. Check those fixes only, and don't raise again what the author rejected with a reason.

## Look for
1. **Bugs:** edge cases, race conditions, partial failures, broken callers, and missing, blank or null data that silently skips a check.
2. **Security:** missing permission checks, injection, path traversal, unvalidated input, leaked secrets, new `secret-guard: allow` comments (each turns off the secret check for its line), private data sent to outside services, and defaults that allow when they should refuse.
3. **Load:** unbounded queries or loops, N+1 calls, missing timeouts or pagination.
4. **Tests:** new logic that can break has a test that would fail if it were wrong. Tests of their own mocks don't count.
5. **Extra code:** unrequested options or abstractions, duplicated helpers, unneeded dependencies.
6. **Docs:** pages this change made wrong, and `node scripts/wiki-lint.mjs` errors.

Skip style preferences and praise.

## Report
For each finding:
- **Severity:** `CRITICAL` (security, data loss, crash), `MAJOR` (bug, missing test for risky logic, wrong docs) or `CUT` (unneeded code)
- **Where:** `path/to/file:42`
- **Problem:** what the code does, and the case where it goes wrong
- **Fix:** the smallest one that works

End with one verdict:
- `APPROVED_FOR_HUMAN`: no findings
- `CHANGES_REQUESTED`: findings remain
- `ESCALATE_TO_HUMAN`: still unresolved after round 2. Describe the trade-off neutrally.

One round is the default. A second and last one, if the user agrees, only checks the fix for a `CRITICAL` or `MAJOR` finding. Never merge.
