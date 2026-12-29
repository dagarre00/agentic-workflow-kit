---
name: wiki-maintainer
description: Ingest sources into docs/wiki, update it, answer from it or lint it. Use when someone adds a brief, transcript, spec or interview answers, or when facts, services or decisions change.
license: MIT
---

# Wiki maintainer

`docs/raw/` holds the original sources. `docs/wiki/` holds what they mean for the project.

## Ingest
1. Run `node scripts/wiki-lint.mjs`. It lists files in `docs/raw/` that no page cites yet. If the user pasted the source or it is elsewhere, save it unchanged in `docs/raw/specs/` first.
2. Read the source and `docs/wiki/index.md`, then only the pages it affects.
3. Put each fact on one page:

| Fact | Page |
| :--- | :--- |
| Who uses it | `personas/<name>.md` |
| What they need | `user-stories/US-NNN-<slug>.md` |
| What it must do | `functional-requirements.md` |
| Security, speed, accessibility | `non-functional-requirements.md` |
| Modules, data, APIs | `architecture/overview.md` |
| A choice between real options | `decisions/ADR-NNNN-<slug>.md` |
| Screens and components | `design-system.md` |
| Services, secret names, deploy steps | `deployment/inventory.md` |
| Work to do later | `todo.md` |
| Project terms | `glossary.md` |

4. If the page doesn't exist yet, copy its template from `resources/` in this skill to the same path in `docs/wiki/`. A `_template.md` gets the page's own name. Remove the placeholders, and link the page from `index.md`.
5. Add the source to `sources:` on every page you changed, for example `sources: ["raw/specs/brief.md"]`. A folder also works.
6. If it contradicts the wiki, show the user both versions and ask. Don't pick one silently.
7. Lint again.

Create a page only when you have something to put in it. If nothing in a source is worth keeping, tell the user instead of writing filler.

## Update
In the same pull request as the code, change the pages it made wrong. Create a missing page as in step 4. Git history is the log, and planned work goes in `todo.md`.

## Lint
`node scripts/wiki-lint.mjs` finds broken links and sources, pages missing from the index, bad frontmatter, secrets and sources not ingested yet. It can't tell whether a page is true. If asked for a full check, also look for pages that contradict each other or the code.

## Rules
- Every page starts with `type` and `status` (`draft`, `active`, `superseded` or `deprecated`). Add `sources` when there are any.
- Never edit or delete files in `docs/raw/`.
- Never write secret values, only names.
- Don't rewrite an accepted decision. Add a new one, and mark the old one `superseded` with a link to it.
- Don't invent facts. Leave a gap and say so.
- In the `agentic-workflow-kit` template itself, keep the wiki and `docs/raw/` blank.
