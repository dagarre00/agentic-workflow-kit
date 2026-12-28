#!/usr/bin/env node
/**
 * Sets up this clone. Safe to run again. init-workflow.sh and init-workflow.ps1 both call this file.
 * Usage: node scripts/init-workflow.mjs [--global] [--protect-main]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { linkSkills, pruneLinks } from "./lib/link-skills.mjs";

const root = path.resolve(import.meta.dirname, "..");
const flags = process.argv.slice(2);
const unknown = flags.filter((f) => !["--global", "--protect-main"].includes(f));
if (unknown.length) {
  console.error(`Unknown option: ${unknown.join(" ")}\nUsage: init-workflow [--global] [--protect-main]`);
  process.exit(2);
}

const run = (bin, args, opts = {}) => spawnSync(bin, args, { cwd: root, encoding: "utf8", windowsHide: true, ...opts });
const git = (...args) => run("git", args).stdout?.trim() ?? "";

function setUpGitHooks() {
  const configured = git("config", "core.hooksPath");
  const defaultDir = path.resolve(root, git("rev-parse", "--git-common-dir"), "hooks");
  const ownHooks = fs.existsSync(defaultDir) ? fs.readdirSync(defaultDir).filter((f) => !f.endsWith(".sample")) : [];
  if (configured === ".githooks" || (!configured && !ownHooks.length)) {
    run("git", ["config", "core.hooksPath", ".githooks"]);
    if (process.platform !== "win32") for (const f of fs.readdirSync(path.join(root, ".githooks"))) fs.chmodSync(path.join(root, ".githooks", f), 0o755);
    console.log("[ok] Git hooks: .githooks");
    return;
  }
  console.log(`[action needed] This project already has Git hooks (${configured || ownHooks.join(", ")}), so they were left alone.`);
  console.log("  Add to your pre-commit hook:  node scripts/scan-secrets.mjs --staged");
  console.log("  Add to your pre-push hook:    .githooks/pre-push (or block pushes to refs/heads/main)");
}

function linkGlobally() {
  for (const dir of [".agents/skills", ".claude/skills", ".gemini/config/skills"]) {
    const target = path.join(os.homedir(), dir);
    fs.mkdirSync(target, { recursive: true });
    pruneLinks(target, path.join(root, ".agents", "skills"));
    for (const entry of fs.readdirSync(path.join(root, ".agents", "skills"), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      const dest = path.join(target, name);
      const source = path.join(root, ".agents", "skills", name);
      const stat = fs.lstatSync(dest, { throwIfNoEntry: false });
      if (stat && !stat.isSymbolicLink()) {
        console.log(`[skipped] ${dest} is your own folder.`);
        continue;
      }
      if (stat) {
        try { fs.unlinkSync(dest); } catch { fs.rmdirSync(dest); }
      }
      fs.symlinkSync(source, dest, "junction");
    }
    console.log(`[ok] Skills linked into ${target}`);
  }
}

setUpGitHooks();
const conflicts = linkSkills(root);
console.log("[ok] Skills linked for Claude Code");
if (conflicts.length) console.log(`[action needed] .claude/skills already has its own: ${conflicts.join(", ")}`);
if (flags.includes("--global")) linkGlobally();

for (const [tool, why] of [["gh", "pull requests and worktree cleanup"], ["rg", "fast search"]]) {
  if (run(tool, ["--version"]).error) console.log(`[missing] ${tool}: needed for ${why}`);
}
let protectStatus = 0;
if (flags.includes("--protect-main")) {
  protectStatus = run(process.execPath, [path.join(root, "scripts", "protect-main.mjs")], { stdio: "inherit" }).status ?? 1;
}

console.log(`
Before you start:
  Antigravity: open this folder and choose to trust it. Project hooks don't load until you do.
  Codex: run /hooks once and trust .codex/hooks.json.
`);
const doctorStatus = run(process.execPath, [path.join(root, "scripts", "doctor.mjs")], { stdio: "inherit" }).status ?? 1;
process.exit(doctorStatus || protectStatus);
