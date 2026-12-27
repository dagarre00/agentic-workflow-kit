---
type: adr
status: active
sources: []
verified: 2026-12-27
stale_after: 365d
---

# ADR-0001: Agentic Software Workflow, Multi-Harness SSoT & GitHub Governance

- **Date:** 2026-12-27
- **Status:** Active (Immutable once accepted — supersede via a new ADR if changed)

## Context
This repository is maintained primarily by AI coding agents across Antigravity (`agy`), Claude Code, and OpenAI Codex, while humans steer architecture, UX choices, and final merges to `main`.

## Decision
1. **Progressive Disclosure Docs:** Combine ICM (L0 `AGENTS.md` → L1 `docs/CONTEXT.md` + `docs/wiki/index.md` → L2 skills → L3–L4 slices) with Karpathy's LLM Wiki (`docs/raw/` immutable, `docs/wiki/` agent-compiled) and Google OKF v0.2 freshness frontmatter.
2. **Single Source of Truth Across Harnesses:** Author instructions in `AGENTS.md` (imported by `CLAUDE.md` via `@AGENTS.md`), skills in `.agents/skills/` (symlinked from `.claude/skills`), and shared hooks in `.agents/hooks/` adapted by `.agents/hooks.json`, `.claude/settings.json`, and `.codex/hooks.json`.
3. **Code Quality:** Enforce Ponytail Full minimalism + 3–5 rounds of fresh-context adversarial PR review (`pr-reviewer`).
4. **Git & GitHub Free Governance:** Trunk-based short-lived branches in isolated `git worktree` sandboxes, human-gated squash merges on `main`, and 3-layer local+CI guardrails compatible with GitHub Free private repositories.
5. **Context Hygiene:** Thin orchestrator + mandatory specialist subagents, progressive search funnel, quiet wrappers (`scripts/run-quiet.sh`), and transparent RTK compression.

## Consequences
- Every agent session loads minimal relevant context and produces auditable, review-ready PRs.
- Teammates can collaborate across Antigravity, Claude Code, and Codex with zero duplicated playbooks.
