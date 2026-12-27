#!/usr/bin/env node
/**
 * Unified Context-Pressure Watchdog Hook — Cross-platform (macOS, Linux, Windows).
 * Works across Antigravity (PreInvocation), Claude Code (UserPromptSubmit),
 * and OpenAI Codex (UserPromptSubmit).
 *
 * Debounces nudges in `.tmp/watchdog_state.json` so reminders fire ONCE per
 * milestone bucket (never spamming every model call).
 */

import fs from "node:fs";
import path from "node:path";

const STEP_THRESHOLDS = [40, 80, 120];
const TURN_THRESHOLDS = [12, 24, 36];

const REMINDER_TEXT =
  "[Context Hygiene Watchdog] Session trajectory is growing large. " +
  "Before continuing: (1) delegate exploration, multi-file edits, test-fix loops, or reviews " +
  "to fresh isolated subagents returning <30-line briefs; (2) flush durable state to " +
  "`docs/wiki/todo.md` and `docs/wiki/log.md`; (3) prefer `node scripts/run-quiet.mjs` / `rtk` and " +
  "bounded line-range reads so the main orchestrator context stays crisp.";

function stateFilePath(payload) {
  const cwd = payload.cwd || process.cwd();
  const tmpDir = path.join(cwd, ".tmp");
  fs.mkdirSync(tmpDir, { recursive: true });
  return path.join(tmpDir, "watchdog_state.json");
}

function loadState(file) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // ignore
  }
  return {};
}

function saveState(file, data) {
  try {
    fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // ignore
  }
}

function main() {
  let raw = "";
  try {
    raw = fs.readFileSync(0, "utf8").trim();
  } catch {
    return 0;
  }
  if (!raw) return 0;

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return 0;
  }

  const isAgy = payload.hookEventName === "PreInvocation";
  const sf = stateFilePath(payload);
  const state = loadState(sf);

  if (isAgy) {
    // Gate strictly on invocationNum == 0 so we never inject mid-turn after tool calls.
    if (Number(payload.invocationNum ?? 1) !== 0) {
      process.stdout.write(JSON.stringify({ injectSteps: [], terminationBehavior: "" }));
      return 0;
    }
    const convId = String(payload.conversationId || "default");
    const steps = Number(payload.initialNumSteps || 0);
    const entry = state[convId] || { last_bucket: 0 };
    let bucket = 0;
    for (const th of STEP_THRESHOLDS) {
      if (steps >= th) bucket = th;
    }
    if (bucket > Number(entry.last_bucket || 0)) {
      entry.last_bucket = bucket;
      state[convId] = entry;
      saveState(sf, state);
      process.stdout.write(
        JSON.stringify({
          injectSteps: [
            {
              systemMessage: {
                systemMessage: `${REMINDER_TEXT} (step milestone: ${steps})`,
              },
            },
          ],
          terminationBehavior: "",
        })
      );
      return 0;
    }
    process.stdout.write(JSON.stringify({ injectSteps: [], terminationBehavior: "" }));
    return 0;
  }

  // Claude Code & Codex UserPromptSubmit
  const sessionId = String(payload.session_id || payload.conversation_id || "default");
  const entry = state[sessionId] || { turns: 0, last_bucket: 0 };
  entry.turns = Number(entry.turns || 0) + 1;
  const turns = entry.turns;
  let bucket = 0;
  for (const th of TURN_THRESHOLDS) {
    if (turns >= th) bucket = th;
  }
  const shouldNudge = bucket > Number(entry.last_bucket || 0);
  if (shouldNudge) entry.last_bucket = bucket;
  state[sessionId] = entry;
  saveState(sf, state);

  if (shouldNudge) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "UserPromptSubmit",
          additionalContext: `${REMINDER_TEXT} (turn milestone: ${turns})`,
        },
      })
    );
  }
  return 0;
}

try {
  process.exit(main());
} catch {
  process.exit(0);
}
