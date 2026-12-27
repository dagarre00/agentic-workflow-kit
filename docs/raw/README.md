# docs/raw/ — Immutable Source Inbox

Files placed here are **read-only inputs** collected from humans, teammates, clients, or external specs:

- `interviews/` — Generated HTML exploratory interviews and exported role-tagged `.json` / `.md` responses.
- `ui-reviews/` — Generated HTML UI option pickers and exported visual decision JSONs.
- `specs/` — External briefs, transcripts, screenshots, or reference documents.

**Contract:** AI agents read from `docs/raw/` and compile knowledge into `docs/wiki/`, citing the raw filename in OKF `sources:` frontmatter. Agents **never** edit or delete historical files inside `docs/raw/`.
