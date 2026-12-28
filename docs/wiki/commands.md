# Verification Commands

> Match test scope to change risk: run **targeted** commands for Tier 1 changes and iteration; run the **full suite** via `node scripts/run-quiet.mjs <label> -- <cmd>` only when needed (Tier 2 before push or Tier 3).

## Targeted (Single File / Fast Check)
Replace with this project's stack:
- **Single test (JS/TS):** `npx vitest run path/to/file.test.ts` *(or `node --test path/to/file.test.mjs`)*
- **Single test (Python):** `pytest -q path/to/test_file.py`
- **Typecheck:** `node scripts/run-quiet.mjs tsc -- npx tsc --noEmit --pretty false`

## Full Suite (Use `run-quiet.mjs` for Noisy Output)
- **Unit tests:** `node scripts/run-quiet.mjs test -- <full-test-command>`
- **Lint:** `node scripts/run-quiet.mjs lint -- <lint-command>`
- **Build:** `node scripts/run-quiet.mjs build -- <build-command>`

## Workflow Checks (Run Only When Docs or Setup Change)
- **Wiki links & secrets:** `node scripts/wiki-lint.mjs`
- **Local hook & skill check:** `node scripts/doctor.mjs`
