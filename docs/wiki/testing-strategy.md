---
type: testing
status: active
sources: []
verified: 2026-12-27
stale_after: 90d
---

# Testing Strategy & Quiet Verification Commands

> Always invoke noisy runners through `node scripts/run-quiet.mjs <label> -- <cmd>` so a passing run prints one line.

## Targeted vs. Full
- **Targeted:** small, scoped edits. Run only the test files that cover the change.
- **Full suite:** shared code, cross-cutting changes, security boundaries, and before opening a PR.

## Stack-Specific Quiet Command Reference
Replace/prune for this project's active stack during `workflow-bootstrap`:

### TypeScript / React / Next.js / Node
- **Typecheck:** `node scripts/run-quiet.mjs tsc -- npx tsc --noEmit --pretty false`
- **Lint:** `node scripts/run-quiet.mjs lint -- npx eslint . --quiet`
- **Targeted Test (single file):** `node scripts/run-quiet.mjs unit-one -- npx vitest run <path/to/file.test.ts> --reporter=dot`
- **Full Suite:** `node scripts/run-quiet.mjs unit -- npx vitest run --reporter=dot`
- **Build:** `node scripts/run-quiet.mjs build -- npm run build`

### Python / FastAPI / Data & AI
- **Lint & Format Check:** `node scripts/run-quiet.mjs ruff -- ruff check --output-format=concise .`
- **Typecheck:** `node scripts/run-quiet.mjs mypy -- mypy --no-error-summary src/`
- **Targeted Test (single file):** `node scripts/run-quiet.mjs pytest-one -- pytest -q --tb=short <path/to/test_file.py>`
- **Full Suite:** `node scripts/run-quiet.mjs pytest -- pytest -q --tb=short`

### Stack-Agnostic Workflow Checks (Always Active)
- **Wiki Health:** `node scripts/wiki-lint.mjs`
- **Harness & Hook Self-Test:** `node scripts/doctor.mjs`
- **Kit Tests (after changing hooks or scripts):** `node scripts/run-quiet.mjs kit -- node --test .agents/tests/kit.test.mjs`
- **Debt Ledger Refresh:** `node scripts/harvest-debt.mjs`

## Ponytail Test Policy
- Every non-trivial branch, loop, parser, financial calculation, or security/authz boundary MUST ship with a focused test.
- Prefer real assertions over mock-heavy tautologies.
- Syntax or parse checks alone don't verify behavior. Test against real or representative inputs, including missing, blank and null values.
