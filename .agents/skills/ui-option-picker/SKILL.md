---
name: ui-option-picker
description: >-
  Generate self-contained, offline interactive HTML UI comparison boards showing
  2-4 distinct live visual/layout variants with desktop/mobile preview,
  mix-and-match controls, and structured decision export before writing UI code.
  Use whenever creating new screens, redesigning layouts, or making visual UX
  changes. Do not use for backend-only tasks or non-visual refactors.
license: MIT
compatibility: Antigravity (agy), Claude Code, OpenAI Codex
---

# UI Option Picker (Rich HTML Visual Review)

Eliminate guesswork and wasted frontend rewrites by letting humans click, resize, compare, and mix live HTML UI options before agents touch application code.

## Inputs
| Source | Path | Why |
| :--- | :--- | :--- |
| HTML Template | `resources/ui-picker-template.html` (in this skill folder) | Zero-CDN offline multi-variant visual board |
| Design System | `docs/wiki/design-system.md` | Existing tokens, typography, and house components |
| Target Story | Relevant `docs/wiki/user-stories/*.md` | User goal, states, and acceptance criteria |

## Process

1. **Read Design Constraints First**
   - Read `docs/wiki/design-system.md` and the specific user story. Check existing UI components in the codebase so variants respect house components (Ponytail rule: house components beat bespoke widgets).

2. **Craft 2–4 Genuinely Distinct Interactive Variants**
   - Avoid cosmetic duplicates. Vary meaningful axes: information hierarchy, navigation pattern, density, interaction flow, or visual tone.
   - Every variant must demonstrate real interactive states (default, hover/focus, empty/loading or active filter/modal) and realistic domain data (no "Lorem ipsum").
   - Respect accessibility basics (contrast >= 4.5:1, semantic labels, keyboard focus rings, >= 12px text).

3. **Save the Canonical Harness-Agnostic HTML Board**
   - Build from `resources/ui-picker-template.html` (100% self-contained zero-CDN inline CSS + JS).
   - Include:
     - Variant cards (Side-by-Side view + Focused inspection view).
     - Viewport toggle (**Desktop / Tablet / Mobile 375px**).
     - Light / Dark preview switch.
     - **Mix & Match selector** (pick base layout from Option A, color/density from Option B, plus per-section comments).
     - **Copy Decision Brief (Markdown)** and **Export JSON** buttons.
   - Save canonical file to `docs/raw/ui-reviews/YYYY-MM-DD-<screen-slug>.html`.

4. **Harness-Agnostic Presentation & Sharing**
   - **Always** reference `docs/raw/ui-reviews/YYYY-MM-DD-<screen-slug>.html`.
   - **Antigravity (`agy`):** also write a user-facing `.html` artifact copy in the artifact directory so the user previews and interacts directly in the side pane.
   - **Claude Code / Codex:** provide the file path (and offer local open or ephemeral preview on request).
   - **Team Sharing:** send the single `.html` file directly over Slack/email/PR (or publish to `gh-pages` only if user explicitly requests a public preview URL and confirms no sensitive data).

5. **Record the Chosen Direction**
   - When the human pastes back their Decision Brief or drops exported JSON into `docs/raw/ui-reviews/`:
     1. Archive raw decision JSON immutably under `docs/raw/ui-reviews/`.
     2. Update `docs/wiki/design-system.md` with any newly locked tokens/patterns and cite the raw review file.
     3. Append a `decision` entry to `docs/wiki/log.md`.
     4. Hand the locked visual contract to `ponytail-coder` for minimal, component-reusing implementation.

## Completion Audit
- [ ] Board renders 100% offline with zero external CDNs or broken assets.
- [ ] At least 2–3 genuinely distinct, interactive variants with realistic copy.
- [ ] Mobile (375px) and Desktop preview modes both render without clipping.
- [ ] Decision export copies cleanly for direct handoff back to the agent.
