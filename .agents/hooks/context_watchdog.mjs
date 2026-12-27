#!/usr/bin/env node
/**
 * Reminds the agent once at each milestone of a long conversation. Shared by every harness.
 * Antigravity calls it before each model call and gives a step count; the others call it once per user message.
 */
import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "./lib/harness.mjs";

const STEP_MILESTONES = [40, 80, 120];
const TURN_MILESTONES = [12, 24, 36];
const REMINDER =
  "This conversation is getting long. Save progress to docs/wiki/todo.md, run noisy commands through " +
  "`node scripts/run-quiet.mjs`, and read line ranges instead of whole files. At a natural stopping point, " +
  "suggest a fresh conversation to the user.";

const stateFile = path.join(PROJECT_ROOT, ".tmp", "watchdog_state.json");

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return {};
  }
}

try {
  const payload = JSON.parse(fs.readFileSync(0, "utf8"));
  // Older agy versions don't send hookEventName, so recognise its own field names too.
  const isAgy = payload.hookEventName === "PreInvocation" || "invocationNum" in payload || "workspacePaths" in payload;
  const id = String(payload.conversationId || payload.session_id || "default");
  const state = loadState();
  const entry = state[id] || { turns: 0, reminded: 0 };

  // agy counts model calls within a turn from 0. Only the first one starts a turn.
  const startsTurn = !isAgy || Number(payload.invocationNum ?? 0) === 0;
  if (startsTurn) entry.turns++;
  const count = isAgy ? Number(payload.initialNumSteps || 0) : entry.turns;
  const milestones = isAgy ? STEP_MILESTONES : TURN_MILESTONES;
  const reached = milestones.filter((m) => count >= m).pop() ?? 0;
  const remind = startsTurn && reached > entry.reminded;

  if (startsTurn) {
    if (remind) entry.reminded = reached;
    state[id] = entry;
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(state));
  }

  if (isAgy) {
    console.log(JSON.stringify({ injectSteps: remind ? [{ systemMessage: { systemMessage: REMINDER } }] : [] }));
  } else if (remind) {
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: REMINDER } }));
  }
} catch (error) {
  console.error(`Context reminder skipped: ${error.message}`);
}
