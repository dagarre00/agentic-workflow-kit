---
name: ponytail-coder
description: Make the smallest complete code change, with tests. Use when writing, fixing or refactoring code.
license: MIT
---

# Ponytail coder

Solve the whole problem with the least new code. Be lazy about the solution, never about the task.

## Before you write
1. Read the task and the code it touches. If a required input is missing or a placeholder, stop and ask.
2. List every place the change must reach: callers, tests, fixtures, config, exports, migrations, docs.
3. Ask what it could break for users: lost or exposed data, callers that stop working. Handling that is in scope. Extra features are not.
4. For a bug, search every caller first, then fix the root cause once in the shared code.

## Take the first option that fully works
1. **Leave it out.** Nobody asked for the option, wrapper, config or "for later" code. Name what you left out in one line.
2. **Reuse what this codebase has**, the way the surrounding code uses it. A house component beats a native widget.
3. **Use the standard library or the platform.**
4. **Use an installed dependency.** Don't add one for a few lines.
5. **Write the minimum new code.** Clear beats clever, and deleting beats adding. Keep the existing structure and naming.

Between two options of the same size, take the one that handles edge cases correctly.

## Never cut
- Validation where outside data comes in: users, webhooks, APIs, files
- Error handling that prevents lost or corrupted data, including in code you move or merge
- Security: permissions, injection, path traversal, secrets, rate limits
- Accessibility: semantic HTML, keyboard use, visible focus, contrast
- Anything the user asked for, or that `docs/wiki/non-functional-requirements.md` requires

## Check it
- New logic that can break (a branch, loop, parser, money, security) ships with one small test that fails if the logic is wrong. Trivial changes need none.
- Test real or representative input, including missing, blank and null values. A test of your own mock proves nothing.
- Mark a shortcut that has a known limit: `// shortcut: <limit>, <when to upgrade>`. Other comments say why, not what.

End your reply with what you skipped or didn't check, and any risk the user should know about.
