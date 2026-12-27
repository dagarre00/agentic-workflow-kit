---
name: context-hygiene
description: >-
  Keep the main conversation crisp and free from context rot through thin
  orchestration, mandatory subagent isolation, progressive code search, quiet
  CLI wrappers, RTK token compression, and milestone state flushes. Use before
  deep codebase searches, long test/debug loops, multi-task execution, or when
  context pressure increases. Do not use as a substitute for task-specific skills.
license: MIT
compatibility: Antigravity (agy), Claude Code, OpenAI Codex
---

# Context Hygiene & Subagent Orchestration

Context window clarity is a finite resource. Prevent pollution upfront rather than relying on lossy late-session compaction.

## 1. Thin Orchestrator Rule (Mandatory Specialist Subagents)
The primary conversation owns ONLY:
- Human dialogue, clarifying goals, and presenting options/PRs.
- Reading L0 (`AGENTS.md`) and L1 (`docs/CONTEXT.md`, `docs/wiki/index.md`).
- Dispatching specialist subagents and integrating their compact results.

**ALWAYS spawn an isolated subagent** (Antigravity `invoke_subagent`, Claude Code Task/subagent, Codex subagent thread) for:
| Workload | Why Isolate? | Required Return Contract |
| :--- | :--- | :--- |
| Multi-file codebase exploration | Dozens of greps/file slices rot main context | <25-line map: exact file paths, line ranges, key symbols |
| Feature implementation & test-fix loops | Retries & compiler logs pollute dialogue | Branch/worktree path, files changed, quiet test status, Ponytail skipped/risk lines |
| Independent PR review (`pr-reviewer`) | Zero implementer bias + clean token window | Verdict (`APPROVED_FOR_HUMAN` / `CHANGES_REQUESTED`) + concise findings |
| Wiki linting (`wiki-maintainer`) | Touches many doc files | Finding count, files fixed, remaining human decisions |
| Parallel tasks (2+ stories) | Prevent branch/file collisions | 1 worktree + 1 subagent per task |

## 2. Progressive Code Search Funnel (Never Dump Whole Files)
Follow this strict order—stop as soon as you locate the exact target lines:
1. **Wiki Map:** Read `docs/wiki/index.md` → relevant `docs/wiki/architecture/overview.md` to identify the subsystem.
2. **File Discovery:** `fd <pattern>` (or glob) — never `find .` into `node_modules/`.
3. **Sparse Match:** `rg -l <symbol>` (filenames only) → `rg -n --max-count 10 <symbol> <dir>` (line numbers).
4. **Structural / Callers:** Prefer `ast-grep` (`sg --pattern ...`) or LSP symbol references when refactoring interfaces or tracing callers.
5. **Bounded Reads:** Read ONLY the target line range (e.g., 40–120 lines around the symbol). Never open lockfiles, `dist/`, `node_modules/`, or 1,000-line files wholesale.

## 3. Quiet Command Output & RTK Compression
- **Automatic RTK Rewriting:** When `rtk` is installed (`./scripts/init-workflow.sh --install-rtk` or `.\scripts\init-workflow.ps1 -InstallRtk`), `.agents/hooks/pre_tool_use.mjs` transparently rewrites noisy shell commands (`git`, `pytest`, `vitest`, `cargo`, `tsc`, `eslint`, `ruff`, `docker`) across Antigravity, Claude Code, and Codex—saving 56–90% of bash output tokens automatically.
- **Zero-Dependency Quiet Wrapper (always available):** For custom scripts, builds, or when `rtk` isn't installed, run:
  ```bash
  node scripts/run-quiet.mjs <label> -- <command...>
  ```
  It captures full output into `.tmp/logs/<label>-<timestamp>.log` and prints ONLY exit status + compact failure summary + log path. On success, context cost is ~2 lines.
- **Stack Quiet Defaults:**
  - TypeScript/Node: `vitest run --reporter=dot`, `jest --silent`, `tsc --noEmit --pretty false`
  - Python: `pytest -q --tb=short`, `ruff check --output-format=concise`
  - Go / Rust: `go test ./...` (quiet on pass), `cargo test -q`

## 4. Context-Awareness & Milestone State Flush
When completing any major stage, or whenever the **Context Watchdog** fires:
1. Persist durable progress to `docs/wiki/todo.md` and `docs/wiki/log.md`.
2. Verify no uncommitted state is stranded in `.worktrees/`.
3. Summarize the current checkpoint in <=10 lines so the human can seamlessly continue or start a fresh thread without losing a single decision.
