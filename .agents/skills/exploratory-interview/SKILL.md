---
name: exploratory-interview
description: >-
  Generate shareable, offline, role-aware rich HTML exploratory interviews for
  solo builders or cross-functional teams (PM, Tech Lead, Designer, DevOps/Sec,
  QA, Client), and ingest exported JSON/Markdown answers into docs/raw/ and
  docs/wiki/ while surfacing cross-role conflicts. Use when scoping a new
  project, epic, architecture change, or ambiguous requirements. Do not use for
  trivial single-file bug fixes or UI visual variant comparisons.
license: MIT
compatibility: Antigravity (agy), Claude Code, OpenAI Codex
---

# Exploratory Interview (Shareable Role-Aware HTML)

Turn ambiguity into structured, multi-stakeholder alignment using harness-agnostic offline HTML files whose answers compile cleanly into the LLM Wiki.

## Inputs
| Source | Path | Why |
| :--- | :--- | :--- |
| HTML Template | `resources/interview-template.html` (in this skill folder) | Zero-CDN offline base template with role filtering, JSON/MD export & Team Merge Lab |
| Wiki Index | `docs/wiki/index.md` | Avoid re-asking settled facts or ADRs |
| Raw Archive | `docs/raw/interviews/` | Store immutable interview artifacts & returned JSON responses |

## Mode A — Generate a New Exploratory Interview

1. **Gather Minimal Context First**
   - Read `docs/wiki/index.md` and only the relevant ADRs/specs (do NOT read unrelated source files).
   - Identify 6–12 high-leverage, non-trivial decisions across relevant roles (`all`, `pm`, `tech-lead`, `design`, `devops-sec`, `qa`, `client`).
   - Every question must include: concrete option cards (marking `(Recommended)` first with trade-off rationale), optional research/context note, single vs. multi-select, and a free-text notes input.

2. **Build the Canonical Harness-Agnostic HTML File**
   - Start from `resources/interview-template.html` (100% self-contained, zero external CDNs, responsive mobile/desktop, light/dark toggle, JSON + Markdown export, built-in multi-role conflict merger).
   - Write the canonical file to `docs/raw/interviews/YYYY-MM-DD-<slug>.html`.
   - **Never** embed harness-specific tokens or external CDN links in the canonical repo file so it works identically offline in any browser when shared over Slack, email, or Git.

3. **Harness-Agnostic Presentation & Sharing Protocol**
   - **Always** link the canonical path `docs/raw/interviews/YYYY-MM-DD-<slug>.html`.
   - **If running in Antigravity (`agy`):** when an interactive side-pane preview is helpful, ALSO emit a user-facing `.html` artifact copy in the Antigravity artifact directory (keep the repo file harness-agnostic).
   - **If running in Claude Code or Codex:** provide the repo file path and, if the user asks to preview locally, offer `open <path>` / `xdg-open <path>` or an ephemeral local HTTP preview; if in Claude Desktop/Web, note the HTML can be pasted/opened as an Artifact.
   - **If the user explicitly requests a shareable URL (GitHub Free account):**
     1. Default safest option (private projects): send the standalone `.html` file via Slack, email, or Drive—zero hosting exposure.
     2. Public URL option (only after explicit user confirmation that contents contain NO secrets/proprietary info): publish to a `gh-pages` branch preview or secret Gist (`https://htmlpreview.github.io/?<raw_url>`).

## Mode B — Ingest & Merge Returned Responses

1. **Archive Immutable Raw Inputs**
   - Save each returned JSON/Markdown answer file verbatim into `docs/raw/interviews/YYYY-MM-DD-<slug>/responses/<role>-<name>.json` (never mutate raw files).
2. **Detect Consensus vs. Cross-Role Conflicts**
   - Compare responses per question across roles (e.g., Product vs. DevOps/Security).
   - **Consensus items:** ready to compile directly into `docs/wiki/`.
   - **Conflict items:** stop and present a crisp side-by-side table showing each role's position, trade-offs, and a recommended resolution for human sign-off *before* locking ADRs or requirements.
3. **Compile Into LLM Wiki (via `wiki-maintainer`)**
   - Update affected pages (`personas/`, `user-stories/`, `functional-requirements.md`, `non-functional-requirements.md`, `architecture/overview.md`, `decisions/ADR-*.md`, `deployment/inventory.md`, `todo.md`), citing `sources: ["raw/interviews/..."]` in OKF frontmatter.
   - Update `docs/wiki/index.md` and append an `ingest` entry to `docs/wiki/log.md`.

## Completion Audit
- [ ] Canonical HTML opens 100% offline with zero external network requests.
- [ ] Export Markdown, Export JSON, and Multi-Role Merge work cleanly.
- [ ] Ingested responses preserve raw originals under `docs/raw/interviews/` and flag any cross-role conflicts explicitly.
