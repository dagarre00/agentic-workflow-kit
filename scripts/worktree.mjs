#!/usr/bin/env node
/**
 * Cross-platform Safe Git Worktree & Trunk-Based Branch Manager (macOS, Linux, Windows).
 * Usage:
 *   node scripts/worktree.mjs new <type>/<slug>
 *   node scripts/worktree.mjs status
 *   node scripts/worktree.mjs sync
 *   node scripts/worktree.mjs cleanup <branch> [--force-abandon]
 *   node scripts/worktree.mjs list
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

function run(bin, args, cwd, opts = {}) {
  return spawnSync(bin, args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    ...opts,
  });
}

function mustGit(args, cwd) {
  const res = run("git", args, cwd);
  if (res.status !== 0) {
    console.error((res.stderr || res.stdout || "git command failed").trim());
    process.exit(res.status || 1);
  }
  return res.stdout.trim();
}

const repoRoot = mustGit(["rev-parse", "--show-toplevel"], process.cwd());
const commonGit = mustGit(["rev-parse", "--git-common-dir"], repoRoot);
const mainRoot = path.resolve(repoRoot, commonGit, "..");
const worktreeDir = path.join(mainRoot, ".worktrees");

const [cmd = "help", ...rest] = process.argv.slice(2);

function validateBranch(b) {
  if (!/^(feat|fix|refactor|docs|chore|test|ci)\/[a-z0-9][a-z0-9._-]*$/.test(b)) {
    console.error(
      `ERROR: Branch '${b}' must match <type>/<kebab-slug> (types: feat, fix, refactor, docs, chore, test, ci).`
    );
    process.exit(1);
  }
}

function baseRef() {
  if (run("git", ["remote", "get-url", "origin"], mainRoot).status === 0) {
    run("git", ["fetch", "--prune", "origin", "main"], mainRoot);
    if (run("git", ["rev-parse", "--verify", "origin/main"], mainRoot).status === 0) {
      return "origin/main";
    }
  }
  return "main";
}

if (cmd === "new") {
  const branch = rest[0] || "";
  if (!branch) {
    console.error("Usage: node scripts/worktree.mjs new <type>/<slug>");
    process.exit(2);
  }
  validateBranch(branch);
  const slug = branch.slice(branch.indexOf("/") + 1);
  const wtPath = path.join(worktreeDir, slug);
  const base = baseRef();
  fs.mkdirSync(worktreeDir, { recursive: true });
  if (fs.existsSync(wtPath)) {
    console.error(`ERROR: Worktree path already exists: ${wtPath}`);
    process.exit(1);
  }
  mustGit(["worktree", "add", "-b", branch, wtPath, base], mainRoot);
  // On Windows without core.symlinks, repair .claude/skills inside the new worktree with an NTFS junction
  if (process.platform === "win32") {
    const wtSkills = path.join(wtPath, ".claude", "skills");
    const wtTarget = path.join(wtPath, ".agents", "skills");
    try {
      const stat = fs.lstatSync(wtSkills);
      if (!stat.isSymbolicLink() && !stat.isDirectory()) {
        fs.unlinkSync(wtSkills);
        fs.symlinkSync(wtTarget, wtSkills, "junction");
        run("git", ["update-index", "--skip-worktree", ".claude/skills"], wtPath);
      }
    } catch {
      // ignore if already healthy
    }
  }
  console.log(`[ok] Created isolated worktree: ${wtPath} (branch: ${branch}, base: ${base})`);
  console.log(`Next: work inside ${wtPath}, commit with Conventional Commits, and push.`);
} else if (cmd === "status") {
  const curBranch = run("git", ["symbolic-ref", "--short", "HEAD"], repoRoot).stdout.trim() || "DETACHED";
  const dirty = run("git", ["status", "--porcelain"], repoRoot)
    .stdout.split(/\r?\n/)
    .filter(Boolean).length;
  console.log(`Branch:   ${curBranch}`);
  console.log(`Worktree: ${repoRoot}`);
  console.log(`Dirty:    ${dirty} file(s)`);
  if (curBranch !== "main" && run("git", ["remote", "get-url", "origin"], repoRoot).status === 0) {
    const pr = run("gh", ["pr", "view", curBranch, "--json", "number,state,url"], repoRoot);
    console.log(`PR:       ${pr.status === 0 ? pr.stdout.trim() : "none open yet"}`);
  }
} else if (cmd === "sync") {
  const curBranch = mustGit(["symbolic-ref", "--short", "HEAD"], repoRoot);
  if (curBranch === "main" || curBranch === "master") {
    if (run("git", ["remote", "get-url", "origin"], repoRoot).status === 0) {
      mustGit(["pull", "--ff-only", "origin", curBranch], repoRoot);
    }
    console.log(`[ok] Synced ${curBranch} (fast-forward only).`);
  } else {
    const base = baseRef();
    mustGit(["rebase", base], repoRoot);
    console.log(`[ok] Rebased ${curBranch} cleanly onto ${base}.`);
  }
} else if (cmd === "cleanup") {
  const branch = rest[0] || "";
  const forceFlag = rest[1] || "";
  if (!branch) {
    console.error("Usage: node scripts/worktree.mjs cleanup <branch> [--force-abandon]");
    process.exit(2);
  }
  if (branch === "main" || branch === "master") {
    console.error(`ERROR: Refusing to delete protected branch '${branch}'.`);
    process.exit(1);
  }
  if (forceFlag !== "--force-abandon") {
    const ghRes = run("gh", ["pr", "view", branch, "--json", "state", "--jq", ".state"], mainRoot);
    const prState = ghRes.status === 0 ? ghRes.stdout.trim() : "UNKNOWN";
    if (prState !== "MERGED") {
      console.error(
        `ERROR: PR for '${branch}' has state '${prState}' (expected MERGED). Refusing deletion to prevent lost work.`
      );
      console.error("  Pass --force-abandon only when explicitly discarding an unmerged spike.");
      process.exit(1);
    }
  }
  const slug = branch.slice(branch.indexOf("/") + 1);
  const wtPath = path.join(worktreeDir, slug);
  if (fs.existsSync(wtPath)) {
    mustGit(["worktree", "remove", "--force", wtPath], mainRoot);
    console.log(`[ok] Removed worktree ${wtPath}`);
  }
  if (run("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], mainRoot).status === 0) {
    mustGit(["branch", "-D", branch], mainRoot);
    console.log(`[ok] Deleted local branch ${branch}`);
  }
  if (run("git", ["remote", "get-url", "origin"], mainRoot).status === 0) {
    run("git", ["push", "origin", "--delete", branch], mainRoot);
    run("git", ["checkout", "main"], mainRoot);
    run("git", ["pull", "--ff-only", "origin", "main"], mainRoot);
  }
  console.log(`[ok] Cleanup complete for ${branch}.`);
} else if (cmd === "list") {
  console.log(mustGit(["worktree", "list"], mainRoot));
} else {
  console.log("Usage: node scripts/worktree.mjs <new|status|sync|cleanup|list> [args...]");
}
