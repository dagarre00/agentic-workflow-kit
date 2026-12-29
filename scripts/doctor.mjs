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
      grep_search: { SearchPath: inRoot(".env"), Query: "A" },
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
    tools: {
      Bash: SHELL_ARGS,
      PowerShell: SHELL_ARGS,
      Read: { file_path: inRoot(".env") },
      Grep: { pattern: ".", path: inRoot(".env") },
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
  const gaps = missed.length ? ` (not guarded: ${missed.join(", ")})` : "";
  const fix = `Compare ${harness.file} and .agents/hooks/lib/harness.mjs with the kit's copies.`;
  check(!missed.length, `${harness.name}: blocks pushes to main and .env access${gaps}`, fix);
}
const agy = HARNESSES[0];
check(!guardBlocks(agy, "run_command", { CommandLine: "git status" }), "Ordinary commands are allowed");

console.log("Git hooks");
const hooksPath = run("git", ["config", "core.hooksPath"]).stdout.trim();
if (hooksPath && hooksPath !== ".githooks") {
  // For example husky, which points Git at .husky/_ and keeps the real hooks one level up.
  const hookDirs = [hooksPath, path.dirname(hooksPath)].map((d) => path.resolve(root, d));
  const scans = hookDirs.some((d) => hasActiveHookLine(path.join(d, "pre-commit"), /\bscan-secrets(?:\.mjs)?\b/));
  check(scans, `Your own hooks (${hooksPath}) run the secret check`, "Add an active line to your pre-commit hook: node scripts/scan-secrets.mjs --staged");
  const pushRule = /\.githooks[/\\]pre-push|refs\/heads\/(?:main|master)|\bmain\b/;
  const blocksMainPush = hookDirs.some((d) => hasActiveHookLine(path.join(d, "pre-push"), pushRule));
  check(blocksMainPush, `Your own hooks (${hooksPath}) guard pushes to main`, "Call .githooks/pre-push from your pre-push hook (or reject pushes to refs/heads/main).");
} else {
  check(hooksPath === ".githooks", "Git uses .githooks in this clone", "Run: node scripts/init-workflow.mjs");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "kit-doctor-"));
  try {
    const hooks = inRoot(".githooks").replace(/\\/g, "/");
    const config = ["user.name=doctor", "user.email=doctor@localhost", "commit.gpgsign=false", `core.hooksPath=${hooks}`].flatMap((c) => ["-c", c]);
    const git = (...args) => run("git", [...config, ...args], { cwd: temp }).status === 0;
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
const frontmatter = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n").split("\n---\n")[0];
const broken = skills.filter((name) => {
  const file = path.join(skillsDir, name, "SKILL.md");
  const linked = inRoot(".claude", "skills", name, "SKILL.md");
  if (!fs.existsSync(file) || !fs.existsSync(linked)) return true;
  const [open, firstKey] = frontmatter(file).split("\n");
  return open !== "---" || firstKey !== `name: ${name}` || frontmatter(file) !== frontmatter(linked);
});
const brokenList = broken.length ? ` (broken: ${broken.join(", ")})` : "";
check(skills.length > 0 && !broken.length, `Every tool can load the ${skills.length} skills${brokenList}`, "Run: node scripts/init-workflow.mjs");
const scripts = ["init-workflow", "protect-main", "review-gate", "run-quiet", "scan-secrets", "wiki-lint", "worktree", "lib/link-skills", "lib/todo"];
const badScripts = scripts.filter((s) => run(process.execPath, ["--check", inRoot("scripts", `${s}.mjs`)]).status !== 0);
check(!badScripts.length, `Scripts are present${badScripts.length ? ` (missing or broken: ${badScripts.join(", ")})` : ""}`);
check(findSecret("password: correct-horse-battery-staple", "docs/wiki/deployment/inventory.md") !== null, "Secret values in inventory.md are recognised");
const ciDir = inRoot(".github", "workflows");
const workflows = fs.existsSync(ciDir) ? fs.readdirSync(ciDir).map((f) => fs.readFileSync(path.join(ciDir, f), "utf8")) : [];
check(workflows.some((text) => text.includes("scan-secrets.mjs")), "A CI workflow runs the secret check", "Restore .github/workflows/ci-guardrails.yml.");
if (!isKitRepo && workflows.some((text) => text.includes("title=CI doesn't run the project's tests"))) {
  console.log("  [WARN] CI doesn't run this project's tests, so a green pull request doesn't show that the project still works.");
  console.log("         Add them to the \"Test the project\" step in .github/workflows/ci-guardrails.yml. Until then, a person merges.");
  console.log("         If another workflow runs them, make it a required check on GitHub and delete that step.");
}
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
