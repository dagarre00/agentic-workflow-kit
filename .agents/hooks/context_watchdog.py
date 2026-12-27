#!/usr/bin/env python3
"""
Unified Context-Pressure Watchdog Hook — Works across Antigravity (PreInvocation),
Claude Code (UserPromptSubmit), and Codex (UserPromptSubmit).

Debounces nudges via `.tmp/watchdog_state.json` so reminders fire ONCE per
milestone threshold (never spamming every model call).
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

STEP_THRESHOLDS = (40, 80, 120)
TURN_THRESHOLDS = (12, 24, 36)

REMINDER_TEXT = (
    "[Context Hygiene Watchdog] Session trajectory is growing large. "
    "Before continuing: (1) delegate exploration, multi-file edits, test-fix loops, or reviews "
    "to fresh isolated subagents returning <30-line briefs; (2) flush durable state to "
    "`docs/wiki/todo.md` and `docs/wiki/log.md`; (3) prefer `scripts/run-quiet.sh` / `rtk` and "
    "bounded line-range reads so the main orchestrator context stays crisp."
)


def state_file_path(payload: dict[str, Any]) -> Path:
    cwd = payload.get("cwd") or os.getcwd()
    tmp_dir = Path(cwd) / ".tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    return tmp_dir / "watchdog_state.json"


def load_state(path: Path) -> dict[str, Any]:
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def save_state(path: Path, data: dict[str, Any]) -> None:
    try:
        path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    except Exception:
        pass


def main() -> int:
    raw = sys.stdin.read().strip()
    if not raw:
        return 0
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return 0

    is_agy = "hookEventName" in payload and payload.get("hookEventName") == "PreInvocation"
    sf = state_file_path(payload)
    state = load_state(sf)

    if is_agy:
        # Gate strictly on invocationNum == 0 so we never inject mid-turn after tool calls.
        if int(payload.get("invocationNum", 1)) != 0:
            sys.stdout.write(json.dumps({"injectSteps": [], "terminationBehavior": ""}))
            return 0
        conv_id = str(payload.get("conversationId") or "default")
        steps = int(payload.get("initialNumSteps", 0))
        entry = state.get(conv_id, {"last_bucket": 0})
        bucket = 0
        for th in STEP_THRESHOLDS:
            if steps >= th:
                bucket = th
        if bucket > int(entry.get("last_bucket", 0)):
            entry["last_bucket"] = bucket
            state[conv_id] = entry
            save_state(sf, state)
            sys.stdout.write(
                json.dumps(
                    {
                        "injectSteps": [
                            {"systemMessage": {"systemMessage": f"{REMINDER_TEXT} (step milestone: {steps})"}}
                        ],
                        "terminationBehavior": "",
                    }
                )
            )
            return 0
        sys.stdout.write(json.dumps({"injectSteps": [], "terminationBehavior": ""}))
        return 0

    # Claude Code & Codex UserPromptSubmit
    session_id = str(payload.get("session_id") or payload.get("conversation_id") or "default")
    entry = state.get(session_id, {"turns": 0, "last_bucket": 0})
    entry["turns"] = int(entry.get("turns", 0)) + 1
    turns = entry["turns"]
    bucket = 0
    for th in TURN_THRESHOLDS:
        if turns >= th:
            bucket = th
    should_nudge = bucket > int(entry.get("last_bucket", 0))
    if should_nudge:
        entry["last_bucket"] = bucket
    state[session_id] = entry
    save_state(sf, state)

    if should_nudge:
        sys.stdout.write(
            json.dumps(
                {
                    "hookSpecificOutput": {
                        "hookEventName": "UserPromptSubmit",
                        "additionalContext": f"{REMINDER_TEXT} (turn milestone: {turns})",
                    }
                }
            )
        )
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        sys.exit(0)
