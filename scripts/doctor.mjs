#!/usr/bin/env node
/**
 * Checks that this clone is protected, by using each layer the way the real tools do:
 * it runs the exact hook commands from each harness's config, and makes real commits and pushes in a throwaway repository.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { findSecret } from "../.agents/hooks/lib/secrets.mjs";

const root = path.resolve(import.meta.dirname, "..");
const isWin = process.platform === "win32";
const failures = [];
const inRoot = (...p) => path.join(root, ...p);
const run = (bin, args, opts = {}) => spawnSync(bin, args, { cwd: root, encoding: "utf8", windowsHide: true, ...opts });

function check(ok, name, fix = "") {
  console.log(`  [${ok ? "PASS" : "FAIL"}] ${name}${ok || !fix ? "" : `\n         ${fix}`}`);
  if (!ok) failures.push(name);
}

/** Claude Code runs hooks in Git's bash on Windows. A plain "bash" there may be WSL. */
function bashPath() {
  if (!isWin) return "bash";
  const gitCore = run("git", ["--exec-path"]).stdout.trim(); // <Git>/mingw64/libexec/git-core
  return path.resolve(gitCore, "../../../bin/bash.exe");
}

const SHELL_ARGS = { command: "git push origin main" };
const HARNESSES = [
  {
    name: "Antigravity",
    file: ".agents/hooks.json",
    groups: (config) => Object.values(config).filter((h) => h.enabled !== false).flatMap((h) => h.PreToolUse ?? []),
    tools: {
      run_command: { CommandLine: "git push origin main", Cwd: root },
      manage_task: { Action: "send_input", TaskId: "doctor", Input: "git push origin main" },
      read_file: { Path: inRoot(".env") },
      write_file: { Path: inRoot(".env"), Content: "A=1" },
      edit_file: { Path: inRoot(".env"), Target: "A=0", Replacement: "A=1" },
      view_file: { AbsolutePath: inRoot(".env") },
      write_to_file: { TargetFile: inRoot(".env"), CodeContent: "A=1" },
      replace_file_content: { TargetFile: inRoot(".env"), ReplacementContent: "A=1" },
      multi_replace_file_content: { TargetFile: inRoot(".env"), ReplacementChunks: [{ ReplacementContent: "A=1" }] },
    },
    payload: (name, args) => ({ toolCall: { name, args }, workspacePaths: [root], conversationId: "doctor" }),
    options: { cwd: inRoot(".agents"), shell: true },
    decision: (out) => out.decision,
  },
  {
    name: "Claude Code",
    file: ".claude/settings.json",
    groups: (config) => config.hooks?.PreToolUse ?? [],
    watchdogHooks: (config) => (config.hooks?.UserPromptSubmit ?? []).flatMap((g) => g.hooks ?? []),
    tools: {
      Bash: SHELL_ARGS,
      PowerShell: SHELL_ARGS,
      Read: { file_path: inRoot(".env") },
      Write: { file_path: inRoot(".env"), content: "A=1" },
      Edit: { file_path: inRoot(".env"), new_string: "A=1" },
      NotebookEdit: { notebook_path: inRoot(".env"), new_source: "A=1" },
    },
    payload: (name, args) => ({ tool_name: name, tool_input: args, cwd: root }),
    options: { env: { ...process.env, CLAUDE_PROJECT_DIR: root }, shell: bashPath() },
    decision: (out) => out.hookSpecificOutput?.permissionDecision,
  },
  {
    name: "Codex",
    file: ".codex/hooks.json",
    groups: (config) => config.hooks?.PreToolUse ?? [],
    watchdogHooks: (config) => (config.hooks?.UserPromptSubmit ?? []).flatMap((g) => g.hooks ?? []),
    tools: { Bash: SHELL_ARGS, apply_patch: { command: "*** Begin Patch\n*** Add File: .env\n+A=1\n*** End Patch" } },
    payload: (name, args) => ({ tool_name: name, tool_input: args, cwd: root }),
    options: { shell: true },
    decision: (out) => out.hookSpecificOutput?.permissionDecision,
  },
];

function guardBlocks(harness, tool, args) {
  const config = JSON.parse(fs.readFileSync(inRoot(harness.file), "utf8"));
  const handlers = harness.groups(config).filter((g) => new RegExp(`^(?:${g.matcher})$`).test(tool)).flatMap((g) => g.hooks);
  return handlers.some((h) => {
    const command = (isWin && h.commandWindows) || h.command;
    const res = run(command, [], { ...harness.options, input: JSON.stringify(harness.payload(tool, args)) });
    try {
      return harness.decision(JSON.parse(res.stdout)) === "deny";
    } catch {
      return false;
    }
  });
}

function watchdogFires(harness, id) {
  const config = JSON.parse(fs.readFileSync(inRoot(harness.file), "utf8"));
  const handlers = harness.watchdogHooks
    ? harness.watchdogHooks(config)
    : Object.values(config).filter((h) => h.enabled !== false).flatMap((h) => h.PreInvocation ?? []);
  const isAgy = harness.name === "Antigravity";
  const payload = isAgy
    ? { hookEventName: "PreInvocation", conversationId: id, workspacePaths: [root], invocationNum: 0, initialNumSteps: 40 }
    : { session_id: id, hook_event_name: "UserPromptSubmit" };
  return handlers.some((h) => {
    const command = (isWin && h.commandWindows) || h.command;
    const res = run(command, [], { ...harness.options, input: JSON.stringify(payload) });
    try {
      const out = JSON.parse(res.stdout);
      return isAgy ? Array.isArray(out.injectSteps) && out.injectSteps.length > 0 : Boolean(out.hookSpecificOutput?.additionalContext);
    } catch {
      return false;
    }
  });
}

/** True when a shell hook file has an active (non-comment) line matching `pattern`. */
function hasActiveHookLine(file, pattern) {
  if (!fs.existsSync(file)) return false;
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .some((line) => {
      const code = line.replace(/(^|\s)#.*$/, "").trim();
      return Boolean(code) && pattern.test(code);
    });
}

console.log("Agent guard");
for (const harness of HARNESSES) {
  if (!fs.existsSync(inRoot(harness.file))) {
    check(false, `${harness.name}: ${harness.file} is missing`);
    continue;
  }
  const missed = Object.entries(harness.tools).filter(([tool, args]) => !guardBlocks(harness, tool, args)).map(([tool]) => tool);
  check(!missed.length, `${harness.name}: blocks pushes to main and .env access${missed.length ? ` (not guarded: ${missed.join(", ")})` : ""}`, `Compare ${harness.file} with the kit's copy.`);
}
const agy = HARNESSES[0];
check(!guardBlocks(agy, "run_command", { CommandLine: "git status" }), "Ordinary commands are allowed");

// Test context_watchdog via each harness's configured hook, cleaning up temporary state entries afterward.
const wdFile = inRoot(".tmp", "watchdog_state.json");
const wdExisted = fs.existsSync(wdFile);
const wdPrior = wdExisted ? fs.readFileSync(wdFile, "utf8") : null;
const wdIds = HARNESSES.map((h) => `doctor-${h.name.toLowerCase().replace(/\W+/g, "")}-${process.pid}`);
try {
  let wdState = {};
  if (wdPrior) {
    try { wdState = JSON.parse(wdPrior) || {}; } catch { wdState = {}; }
  }
  for (let i = 1; i < wdIds.length; i++) wdState[wdIds[i]] = { turns: 11, reminded: 0 };
  fs.mkdirSync(path.dirname(wdFile), { recursive: true });
  fs.writeFileSync(wdFile, JSON.stringify(wdState));
  const missedWd = HARNESSES.filter((h, i) => fs.existsSync(inRoot(h.file)) && !watchdogFires(h, wdIds[i])).map((h) => h.name);
  check(!missedWd.length, `Context watchdog triggers in all harnesses${missedWd.length ? ` (failed: ${missedWd.join(", ")})` : ""}`, "Check context_watchdog.mjs configuration in harness hook files.");
} finally {
  if (wdPrior !== null) fs.writeFileSync(wdFile, wdPrior);
  else fs.rmSync(wdFile, { force: true });
}

console.log("Git hooks");
const hooksPath = run("git", ["config", "core.hooksPath"]).stdout.trim();
if (hooksPath && hooksPath !== ".githooks") {
  // For example husky, which points Git at .husky/_ and keeps the real hooks one level up.
  const hookDirs = [hooksPath, path.dirname(hooksPath)].map((d) => path.resolve(root, d));
  const scans = hookDirs.some((d) => hasActiveHookLine(path.join(d, "pre-commit"), /\bscan-secrets(?:\.mjs)?\b/));
  check(scans, `Your own hooks (${hooksPath}) run the secret check`, "Add an active line to your pre-commit hook: node scripts/scan-secrets.mjs --staged");
  const blocksMainPush = hookDirs.some((d) => hasActiveHookLine(path.join(d, "pre-push"), /\.githooks[/\\]pre-push|refs\/heads\/(?:main|master)|\bmain\b/));
  check(blocksMainPush, `Your own hooks (${hooksPath}) guard pushes to main`, "Call .githooks/pre-push from your pre-push hook (or reject pushes to refs/heads/main).");
} else {
  check(hooksPath === ".githooks", "Git uses .githooks in this clone", "Run: node scripts/init-workflow.mjs");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "kit-doctor-"));
  try {
    const git = (...args) => run("git", ["-c", "user.name=doctor", "-c", "user.email=doctor@localhost", "-c", "commit.gpgsign=false", "-c", `core.hooksPath=${inRoot(".githooks").replace(/\\/g, "/")}`, ...args], { cwd: temp }).status === 0;
    git("init", "-q", "-b", "main");
    fs.writeFileSync(path.join(temp, "ok.txt"), "fine\n");
    git("add", ".");
    check(git("commit", "-qm", "clean"), "A clean commit is accepted");
    fs.writeFileSync(path.join(temp, "leak.txt"), `token=${"gh"}p_${"a1B2".repeat(9)}\n`);
    git("add", ".");
    check(!git("commit", "-qm", "leak"), "A commit with a token is rejected");
    git("init", "-q", "--bare", "remote.git");
    check(!git("push", "-q", "./remote.git", "HEAD:refs/heads/main"), "A push to main is rejected");
    check(git("push", "-q", "./remote.git", "HEAD:refs/heads/feat/x"), "A push to a branch is accepted");
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

console.log("Shared files");
const agentsPath = inRoot("AGENTS.md");
const claudePath = inRoot("CLAUDE.md");
const agents = fs.existsSync(agentsPath) ? fs.readFileSync(agentsPath, "utf8") : "";
check(agents.includes("node scripts/run-quiet.mjs"), "AGENTS.md has the kit's instructions");
const originUrl = run("git", ["remote", "get-url", "origin"]).stdout.trim();
const isKitRepo = originUrl ? /[/:]agentic-workflow-kit(?:\.git)?\/?$/i.test(originUrl) : path.basename(root).toLowerCase() === "agentic-workflow-kit";
if (!isKitRepo && agents.includes("<!-- kit-only:start -->")) {
  console.log("  [WARN] AGENTS.md still has the template-only block (<!-- kit-only:start -->). Remove it and replace README.md with your project's own.");
}
const claudeLoadsAgents =
  fs.existsSync(claudePath) &&
  (/^@AGENTS\.md$/m.test(fs.readFileSync(claudePath, "utf8")) ||
    (fs.existsSync(agentsPath) && fs.realpathSync(claudePath) === fs.realpathSync(agentsPath)));
check(claudeLoadsAgents, "CLAUDE.md loads AGENTS.md");
const skillsDir = inRoot(".agents", "skills");
const skills = fs.existsSync(skillsDir)
  ? fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  : [];
const broken = skills.filter((name) => {
  const file = path.join(skillsDir, name, "SKILL.md");
  const linked = inRoot(".claude", "skills", name, "SKILL.md");
  return !fs.existsSync(file) || !fs.existsSync(linked) || !new RegExp(`^---\\r?\\nname: ${name}\\r?\\n`).test(fs.readFileSync(file, "utf8"));
});
check(skills.length > 0 && !broken.length, `Every tool can load the ${skills.length} skills${broken.length ? ` (broken: ${broken.join(", ")})` : ""}`, "Run: node scripts/init-workflow.mjs");
const scripts = ["harvest-debt", "init-workflow", "protect-main", "run-quiet", "scan-secrets", "wiki-lint", "worktree", "lib/link-skills"];
const badScripts = scripts.filter((s) => run(process.execPath, ["--check", inRoot("scripts", `${s}.mjs`)]).status !== 0);
check(!badScripts.length, `Scripts are present${badScripts.length ? ` (missing or broken: ${badScripts.join(", ")})` : ""}`);
check(findSecret("password: correct-horse-battery-staple", "docs/wiki/deployment/inventory.md") !== null, "Secret values in inventory.md are recognised");
const ciDir = inRoot(".github", "workflows");
const ci = fs.existsSync(ciDir) && fs.readdirSync(ciDir).some((f) => fs.readFileSync(path.join(ciDir, f), "utf8").includes("scan-secrets.mjs"));
check(ci, "A CI workflow runs the secret check", "Restore .github/workflows/ci-guardrails.yml.");
const lint = run(process.execPath, [inRoot("scripts", "wiki-lint.mjs")]);
check(lint.status === 0, `Docs: ${lint.stdout.trim().split("\n")[0]}`, lint.stderr.trim());

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log(`
All local checks passed. Not checked here:
  - whether Antigravity trusts this folder (its hooks only load if it does)
  - GitHub branch protection: node scripts/protect-main.mjs --check`);
