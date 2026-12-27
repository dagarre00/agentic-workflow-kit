---
name: ui-option-picker
description: Build an offline HTML page of 2-4 live design options to choose from. Use before creating or redesigning a screen.
license: MIT
---

# UI option picker

Let humans compare, resize, and mix 2–4 live offline HTML options before writing application UI code.

## Process
1. **Read constraints:** check `docs/wiki/design-system.md`, the relevant user story, and existing house components (reuse house components over bespoke widgets).
2. **Build 2–4 distinct interactive variants:**
   - Vary real axes (hierarchy, navigation, density, interaction flow, tone)—no cosmetic duplicates.
   - Include live interactive states and realistic domain copy (no Lorem ipsum).
   - Meet accessibility basics: contrast >= 4.5:1, semantic labels, `:focus-visible` rings, >= 12px text.
3. **Assemble from `resources/ui-picker-template.html`:**
   - Zero external CDNs; put each variant in `<template data-variant="A">` (standard `<style>` and `<script>` work inside).
   - Keep Desktop/Tablet/Mobile (375px) toggle, Side-by-Side/Focused view, Light/Dark theme sync, Mix & Match selectors, inline Export Preview, and JSON/Markdown export.
   - Save canonical file to `docs/raw/ui-reviews/YYYY-MM-DD-<screen-slug>.html` (not in the blank template repo itself).
4. **Share cleanly:**
   - Always link the canonical repo path (in project repos).
   - **Antigravity:** also emit a user-facing `.html` artifact copy for side-pane preview.
   - **Claude Code / Codex:** provide the repo file path (offer local open on request).
5. **Lock chosen direction:**
   - Archive returned decision JSON under `docs/raw/ui-reviews/`.
   - Update `docs/wiki/design-system.md` and `docs/wiki/log.md` citing the raw file, then implement with `ponytail-coder`.
