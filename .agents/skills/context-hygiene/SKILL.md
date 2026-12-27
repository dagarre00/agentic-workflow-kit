---
name: context-hygiene
description: Find code and run long tasks without filling the conversation. Use for searches across many files, long debugging loops, or when context runs low.
license: MIT
---

# Context hygiene

## Search in steps
Stop as soon as you have the lines you need.
1. If you don't know the area, check `docs/wiki/architecture/overview.md`.
2. Find files by name (`fd`, or your file-search tool), then by content with names only (`rg -l <symbol>`).
3. Get line numbers (`rg -n --max-count 10 <symbol> <dir>`), then read 40-120 lines around them.
4. When changing an interface, find every caller.

## Keep output short
- Run tests, builds and linters through `node scripts/run-quiet.mjs <label> -- <command>`. A pass prints one line. A failure prints a short excerpt and the path of the full log, which you can search or read by line range.
- Use quiet flags where they exist: `vitest run --reporter=dot`, `tsc --noEmit --pretty false`, `pytest -q --tb=short`, `cargo test -q`.

## When to use a subagent
Each subagent starts from nothing and reads its instructions again, so it only pays off when the work is big or noisy:
- searching or reading more than about 10 files
- a test-and-fix loop with long output that you can't shorten
- an independent review (`pr-reviewer`)
- two or more unrelated tasks at once, each in its own worktree

Do everything else yourself. Give the subagent the goal, the paths you already know and the format you want back: file paths with line ranges, what changed, test status, and what it didn't check, in under 30 lines.

## Long conversations
At a natural stopping point, or when the reminder appears:
1. Save progress to `docs/wiki/todo.md`.
2. Commit work in progress on its branch.
3. Tell the user the current state in 10 lines or fewer, and suggest a fresh conversation.
