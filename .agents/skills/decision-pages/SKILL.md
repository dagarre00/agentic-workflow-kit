---
name: decision-pages
description: Build an offline HTML page that people answer, either an interview to settle requirements or 2-4 live UI designs to choose from. Use for new projects, big or unclear features, and before creating or redesigning a screen.
license: MIT
---

# Decision pages

One HTML file that works offline, which the user can send to anyone. If the user can settle it in a few chat questions, ask those instead.

## Build the page
Read `docs/wiki/index.md` first, so you don't ask what is already settled. Start from a template and keep its features. Use no external URLs.

**Interview:** `resources/interview-template.html`, saved as `docs/raw/interviews/YYYY-MM-DD-<slug>.html`
- Ask 6-12 questions that change what gets built, tagged by role (`all`, `pm`, `tech-lead`, `design`, `devops-sec`, `qa`, `client`).
- Give concrete options with their trade-offs, the recommended one first, and room for notes.
- Give each interview its own `id`. The browser saves answers under it.

**UI options:** `resources/ui-picker-template.html`, saved as `docs/raw/ui-reviews/YYYY-MM-DD-<screen>.html`
- Read the design system and the user story, if `index.md` lists them. Reuse house components.
- Build 2-4 working variants, each in `<template data-variant="A">`. They should differ in layout, navigation, density or flow, not just color.
- Use realistic text, interactive states, contrast of at least 4.5:1, visible focus and text of at least 12px.

## Share it
Give the file path. In Antigravity, also save a copy as an artifact so it opens in the side pane. Publish it online only if the user confirms it holds nothing private.

## Use the answers
1. Save each returned file unchanged, in `docs/raw/interviews/YYYY-MM-DD-<slug>/` or `docs/raw/ui-reviews/`.
2. Where people disagree, show the options side by side with a recommendation, and let the user decide.
3. Ingest the result with `wiki-maintainer`. A UI choice goes in `design-system.md`.
