/**
 * The only file that knows how each harness names its tools and formats its answers.
 * To support another harness, add its names here and a config file that calls pre_tool_use.mjs.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

// Antigravity starts hooks in .agents/, so the payload or this file's location gives the project, not process.cwd().
export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const KINDS = {
  // Antigravity (active and retired tool names)
  run_command: "shell",
  manage_task: "shell",
  read_file: "read",
  write_file: "write",
  edit_file: "write",
  view_file: "read",
  grep_search: "search",
  write_to_file: "write",
  replace_file_content: "write",
  multi_replace_file_content: "write",
  // Claude Code and Codex
  Bash: "shell",
  PowerShell: "shell",
  Read: "read",
  Grep: "search",
  Write: "write",
  Edit: "write",
  MultiEdit: "write",
  NotebookEdit: "write",
  apply_patch: "write",
};

const PATH_KEYS = ["Path", "AbsolutePath", "TargetFile", "SearchPath", "file_path", "notebook_path", "path"];
const RANGE_KEYS = ["StartLine", "EndLine", "offset", "limit"];
// Text being replaced. A secret there is on its way out, so removing one must stay possible.
const OLD_TEXT_KEYS = new Set(["old_string", "TargetContent", "Target"]);

function textValues(value) {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, v]) => (OLD_TEXT_KEYS.has(key) ? [] : textValues(v)));
}

/** Turns any harness's payload into { harness, kind, command, cwd, paths, globs, content, bounded }. */
export function readCall(payload) {
  const isAgy = Boolean(payload.toolCall);
  const name = isAgy ? payload.toolCall.name : payload.tool_name;
  const args = (isAgy ? payload.toolCall.args : payload.tool_input) || {};
  const base = payload.cwd || payload.workspacePaths?.[0] || PROJECT_ROOT;
  const kind = KINDS[name];

  let content = kind === "write" ? textValues(args).join("\n") : "";
  const paths = PATH_KEYS.map((k) => args[k]).filter((p) => typeof p === "string" && p);
  if (name === "apply_patch") {
    paths.push(...[...content.matchAll(/^\*\*\* (?:Add File|Update File|Move to): (.+)$/gm)].map((m) => m[1].trim()));
    content = content.replace(/^-.*$/gm, "");
  }

  return {
    harness: isAgy ? "antigravity" : "claude-codex",
    kind,
    command: String(args.CommandLine ?? args.command ?? (name === "manage_task" ? args.Input : "") ?? ""),
    cwd: path.resolve(base, args.Cwd || "."),
    paths,
    // One filter can hold several patterns, separated by spaces or by commas outside braces.
    globs: [args.glob, args.Includes].flat().filter((g) => typeof g === "string").flatMap((g) => g.split(/\s+|,(?![^{]*\})/)).filter(Boolean),
    content,
    bounded: RANGE_KEYS.some((k) => args[k] != null),
  };
}

/** `reason` blocks the call. Without one, the harness applies its normal permission rules. */
export function writeDecision(harness, reason) {
  if (harness === "antigravity") {
    // "allow" passes evaluation on to remaining hooks and normal permission settings (also the default if omitted).
    console.log(JSON.stringify(reason ? { decision: "deny", reason } : { decision: "allow" }));
  } else if (reason) {
    console.log(JSON.stringify({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
    }));
  }
}
