---
type: testing
status: active
sources: []
verified: 2026-12-27
stale_after: 90d
---

# Testing Strategy & Quiet Verification Commands

> Always invoke noisy runners through `./scripts/run-quiet.sh <label> -- <cmd>` (or RTK-rewritten commands) so passing runs emit ~2 lines into agent context.

## Stack-Specific Quiet Command Reference
Replace/prune for this project's active stack during `workflow-bootstrap`:

### TypeScript / React / Next.js / Node
- **Typecheck:** `./scripts/run-quiet.sh tsc -- npx tsc --noEmit --pretty false`
- **Lint:** `./scripts/run-quiet.sh lint -- npx eslint . --quiet`
- **Unit Tests:** `./scripts/run-quiet.sh unit -- npx vitest run --reporter=dot`
- **Build:** `./scripts/run-quiet.sh build -- npm run build`

### Python / FastAPI / Data & AI
- **Lint & Format Check:** `./scripts/run-quiet.sh ruff -- ruff check --output-format=concise .`
- **Typecheck:** `./scripts/run-quiet.sh mypy -- mypy --no-error-summary src/`
- **Unit Tests:** `./scripts/run-quiet.sh pytest -- pytest -q --tb=short`

### Stack-Agnostic Workflow Checks (Always Active)
- **Wiki Health:** `./scripts/wiki-lint.sh`
- **Harness & Hook Self-Test:** `./scripts/doctor.sh`
- **Debt Ledger Refresh:** `./scripts/harvest-debt.sh`

## Ponytail Test Policy
- Every non-trivial branch, loop, parser, financial calculation, or security/authz boundary MUST ship with a focused test.
- Prefer real assertions over mock-heavy tautologies.
