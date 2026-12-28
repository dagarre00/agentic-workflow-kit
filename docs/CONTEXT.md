# docs/CONTEXT.md — Documentation Router (ICM Layer 1)

> Which page to open for which task. Start with `wiki/index.md` if you need project background.

## What to Load (Selective Progressive Disclosure)

| Resource | When to Load | Why |
| :--- | :--- | :--- |
| `wiki/index.md` | Looking for project background | 1-line catalog of every compiled wiki page |
| `wiki/todo.md` | Picking up or updating tracked work | Active backlog, branch mapping, blockers |
| `wiki/personas/` & `wiki/user-stories/` | Scoping features or UI reviews | Target users & acceptance criteria |
| `wiki/functional-requirements.md` | Planning or verifying behavior | Numbered `FR-NNN` behavior contracts |
| `wiki/non-functional-requirements.md` | Before coding or PR review | Security, auth, SLO, a11y non-negotiables |
| `wiki/architecture/overview.md` | Locating subsystems | Module boundaries before code search |
| `wiki/architecture/data-model.md` | Schema or migration work | Entities & persistence invariants |
| `wiki/architecture/api-contracts.md` | API / webhook / client work | Endpoint schemas & error shapes |
| `wiki/decisions/` | Before proposing tech changes | Immutable ADRs — do not re-litigate settled choices |
| `wiki/design-system.md` | Any UI mockup or frontend work | Approved tokens, components & UI picker picks |
| `wiki/deployment/inventory.md` | Infra, env vars, or deploy work | Active services & secret **names/vaults only** |
| `wiki/deployment/runbooks/` | Releases, migrations, incidents | Operational checklists & rollback steps |
| `wiki/testing-strategy.md` | Running verification or CI edits | Quiet test/lint/typecheck commands |
| `wiki/debt-ledger.md` | Refactors & periodic audits | Harvested Ponytail `shortcut:` markers |
| `wiki/glossary.md` | Naming new models/APIs/UI copy | Ubiquitous domain terms |

## What NOT to Load

| Resource | Why |
| :--- | :--- |
| Entire `raw/` folder | `raw/` is an immutable archive; read ONLY the specific raw file currently being ingested |
| Superseded ADRs (`status: superseded`) | Load only the active superseding ADR unless doing historical archaeology |
| Full `wiki/log.md` | Use `tail -n 20 docs/wiki/log.md` or `rg "^## \[" docs/wiki/log.md \| tail -10` |
| Unrelated personas / user stories | Open only the story/persona tied to the active task |
