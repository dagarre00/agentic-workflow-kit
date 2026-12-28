#!/usr/bin/env node
/**
 * One branch and one folder per task.
 * Usage:
 *   node scripts/worktree.mjs todo                 lists docs/wiki/todo.md on origin, and who has taken what
 *   node scripts/worktree.mjs take <id> [--here]   claims a todo for this clone and starts its branch
 *   node scripts/worktree.mjs new <type>/<slug>
 *   node scripts/worktree.mjs status | sync | list
 *   node scripts/worktree.mjs cleanup <branch> [--force-abandon]
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { linkSkills } from "./lib/link-skills.mjs";
import { TODO_FILE, TYPES, isBranchName, parseTodos } from "./lib/todo.mjs";

function run(bin, args, cwd) {
  return spawnSync(bin, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true });
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function git(args, cwd = mainRoot) {
  const res = run("git", args, cwd);
  if (res.status !== 0) {
    const raw = (res.stderr || res.error?.message || res.stdout || `git ${args[0]} failed`).trim();
    fail(raw.length > 2000 ? `${raw.slice(0, 2000)}… [truncated]` : raw);
  }
  return res.stdout.trim();
}

const gitOk = (args, cwd = mainRoot) => run("git", args, cwd).status === 0;
const lines = (text) => text.split(/\r?\n/).filter(Boolean);

const here = git(["rev-parse", "--show-toplevel"], process.cwd());
const mainRoot = path.resolve(here, git(["rev-parse", "--git-common-dir"], here), "..");
const hasOrigin = gitOk(["remote", "get-url", "origin"]);

function defaultBranch() {
  const remoteHead = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], mainRoot);
  if (remoteHead.status === 0) return remoteHead.stdout.trim().replace(/^origin\//, "");
  for (const name of ["main", "master"]) {
    if (gitOk(["rev-parse", "--verify", `origin/${name}`]) || gitOk(["rev-parse", "--verify", name])) return name;
  }
  return "main";
}
const trunk = defaultBranch();

/** Fetches the newest trunk and returns the ref to branch from. Says so when it may be old. */
function freshBase() {
  if (!hasOrigin) return trunk;
  const fetched = gitOk(["fetch", "--prune", "origin", trunk]);
  if (!gitOk(["rev-parse", "--verify", `origin/${trunk}`])) return trunk;
  if (!fetched) console.error(`WARNING: couldn't reach origin. Using the last downloaded origin/${trunk}, which may be old.`);
  return `origin/${trunk}`;
}

function findWorktree(branch) {
  for (const block of git(["worktree", "list", "--porcelain"]).split(/\r?\n\r?\n/)) {
    if (lines(block).includes(`branch refs/heads/${branch}`)) return path.resolve(lines(block)[0].replace(/^worktree /, ""));
  }
  return null;
}

const IGNORED_NOISE_DIRS = [
  "node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".nox",
  "dist", "build", "out", ".next", ".nuxt", ".svelte-kit", ".turbo", ".cache", ".parcel-cache", ".vite", ".angular",
  ".gradle", "target", "coverage", ".nyc_output", ".tmp", ".worktrees",
];
const IGNORED_NOISE_FILES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

function isManagedSkillLink(dir, rel) {
  const posix = rel.replace(/\\/g, "/");
  if (posix !== ".claude/skills" && !posix.startsWith(".claude/skills/")) return false;
  const shared = path.join(dir, ".agents", "skills");
  const top = path.join(dir, ".claude", "skills");
  try {
    const topStat = fs.lstatSync(top);
    if (topStat.isSymbolicLink() && fs.realpathSync(top) === fs.realpathSync(shared)) return true;
    const parts = posix.split("/");
    if (parts.length >= 3) {
      const sub = path.join(top, parts[2]);
      const subStat = fs.lstatSync(sub);
      if (subStat.isSymbolicLink() && fs.realpathSync(sub) === fs.realpathSync(path.join(shared, parts[2]))) return true;
    }
  } catch {}
  return false;
}

function filesEqual(a, b, size) {
  if (size <= 1024 * 1024) return fs.readFileSync(a).equals(fs.readFileSync(b));
  const chunk = 64 * 1024;
  const bufA = Buffer.allocUnsafe(chunk);
  const bufB = Buffer.allocUnsafe(chunk);
  let fdA = null;
  let fdB = null;
  try {
    fdA = fs.openSync(a, "r");
    fdB = fs.openSync(b, "r");
    let pos = 0;
    while (pos < size) {
      const nA = fs.readSync(fdA, bufA, 0, chunk, pos);
      const nB = fs.readSync(fdB, bufB, 0, chunk, pos);
      if (nA !== nB || !bufA.subarray(0, nA).equals(bufB.subarray(0, nB))) return false;
      if (nA === 0) break;
      pos += nA;
    }
    return true;
  } finally {
    if (fdA !== null) fs.closeSync(fdA);
    if (fdB !== null) fs.closeSync(fdB);
  }
}

function differsFromMain(dir, rel) {
  const localPath = path.join(dir, rel);
  let localStat;
  try {
    localStat = fs.lstatSync(localPath);
  } catch {
    return false;
  }
  if (!localStat.isFile()) return false;
  const mainPath = path.join(mainRoot, rel);
  try {
    const mainStat = fs.lstatSync(mainPath);
    if (!mainStat.isFile() || mainStat.size !== localStat.size) return true;
    return !filesEqual(localPath, mainPath, localStat.size);
  } catch {
    return true;
  }
}

/** Files in the worktree that exist nowhere else (tracked/untracked changes plus non-build ignored files). */
function unsavedFiles(dir) {
  const dirty = lines(git(["-c", "core.quotePath=false", "status", "--porcelain", "--untracked-files=all"], dir));
  // List every ignored file outside known dependency/build/cache trees so local data & configs aren't silently deleted.
  const excludes = IGNORED_NOISE_DIRS.map((d) => `:(exclude,glob)**/${d}/**`);
  const listed = run(
    "git",
    ["-c", "core.quotePath=false", "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ".", ...excludes],
    dir
  );
  if (listed.status !== 0) {
    const raw = (listed.stderr || listed.error?.message || "git ls-files failed").trim();
    fail(raw.length > 2000 ? `${raw.slice(0, 2000)}… [truncated]` : raw);
  }
  const ignored = listed.stdout
    .split("\0")
    .filter(Boolean)
    .filter((file) => {
      const base = path.posix.basename(file.replace(/\\/g, "/")).toLowerCase();
      if (IGNORED_NOISE_FILES.has(base)) return false;
      if (isManagedSkillLink(dir, file)) return false;
      return differsFromMain(dir, file);
    })
    .map((file) => `!! ${file}`);
  return [...dirty, ...ignored];
}

/** The pull request's state, and the commits on `branch` that it doesn't contain. */
function pullRequest(branch) {
  const res = run("gh", ["pr", "view", branch, "--json", "state,number"], mainRoot);
  if (res.status !== 0) return { state: "NOT FOUND" };
  const { state, number } = JSON.parse(res.stdout);
  if (!gitOk(["fetch", "origin", `refs/pull/${number}/head`])) return { state, number };
  return { state, number, head: git(["rev-parse", "FETCH_HEAD"]) };
}

function checkBranchName(branch) {
  if (!isBranchName(branch)) fail(`ERROR: '${branch}' must look like <type>/<slug>, where type is one of ${TYPES.join(", ")}.`, 2);
}

// The type is part of the folder name, so feat/login and fix/login never share a folder.
const folderFor = (branch) => path.join(mainRoot, ".worktrees", branch.replace("/", "-"));

/** The todos on origin's trunk. Never uses an old copy: that could offer something already finished. */
function sharedTodos() {
  if (!hasOrigin) fail("ERROR: todos are claimed on origin, and this repository has no origin.");
  if (!gitOk(["fetch", "origin", trunk])) fail("ERROR: couldn't reach origin, so there is no way to tell what is taken. Nothing was claimed.");
  const file = run("git", ["show", `origin/${trunk}:${TODO_FILE}`], mainRoot);
  if (file.status !== 0) fail(`ERROR: ${trunk} on origin has no ${TODO_FILE}.`);
  return parseTodos(file.stdout).filter((todo) => todo.id);
}

function originBranches() {
  return new Set(lines(git(["ls-remote", "--heads", "origin"])).map((line) => line.split("\t")[1].replace("refs/heads/", "")));
}

/** Downloads a branch from origin and says who last worked on it, and when. */
function holder(branch) {
  if (!gitOk(["fetch", "origin", `refs/heads/${branch}`])) return "unknown";
  return git(["log", "-1", "--format=%an, %ar", "FETCH_HEAD"]);
}

/** True when the branch on origin changes no files, so it is only a claim. */
function isOnlyClaim(branch) {
  if (!gitOk(["fetch", "origin", trunk]) || !gitOk(["fetch", "origin", `refs/heads/${branch}`])) return false;
  const tip = git(["rev-parse", "FETCH_HEAD"]);
  return gitOk(["diff", "--quiet", `origin/${trunk}...${tip}`]);
}

const commands = {
  todo() {
    const todos = sharedTodos();
    if (!todos.length) console.log(`No todos in ${TODO_FILE} on ${trunk}.`);
    const taken = originBranches();
    for (const { id, text } of todos) console.log(`${taken.has(id) ? `[taken: ${holder(id)}]` : "[free]"} ${id}: ${text}`);
  },

  take([id = "", flag]) {
    checkBranchName(id);
    if (flag && flag !== "--here") fail("Usage: node scripts/worktree.mjs take <id> [--here]", 2);
    if (!sharedTodos().some((todo) => todo.id === id)) {
      fail(`ERROR: '${id}' isn't in ${TODO_FILE} on ${trunk}. It may be finished, or its pull request isn't merged yet.`);
    }
    const dir = folderFor(id);
    // Check everything that could stop the branch from starting before claiming it.
    if (gitOk(["show-ref", "--verify", "--quiet", `refs/heads/${id}`])) fail(`ERROR: this clone already has a branch '${id}'. Continue there: ${findWorktree(id) ?? `git checkout ${id}`}`);
    if (flag && git(["status", "--porcelain"], here)) fail("ERROR: this folder has uncommitted changes. Commit them first, or leave out --here to get a separate folder.");
    if (!flag && fs.existsSync(dir)) fail(`ERROR: ${dir} already exists.`);

    // The random line makes every claim a different commit, even for one person on two computers in the same second.
    const claim = git(["commit-tree", `origin/${trunk}^{tree}`, "-p", `origin/${trunk}`, "-m", `chore: take ${id}`, "-m", `Claim: ${randomUUID()}`]);
    // The empty lease means "only if this branch doesn't exist". Origin checks that itself, so only one claim can win.
    const pushed = run("git", ["push", `--force-with-lease=refs/heads/${id}:`, "origin", `${claim}:refs/heads/${id}`], mainRoot);
    if (pushed.status !== 0) {
      if (originBranches().has(id)) fail(`TAKEN: '${id}' (${holder(id)}). Pick another one: node scripts/worktree.mjs todo`);
      fail(`ERROR: couldn't claim '${id}'.\n${pushed.stderr.trim()}`);
    }

    const start = flag ? ["checkout", "--no-track", "-b", id, claim] : ["worktree", "add", "--no-track", "-b", id, dir, claim];
    const started = run("git", start, flag ? here : mainRoot);
    if (started.status !== 0) {
      const released = gitOk(["push", `--force-with-lease=refs/heads/${id}:${claim}`, "origin", `:refs/heads/${id}`]);
      fail(`ERROR: couldn't start '${id}', and the claim was ${released ? "released" : "NOT released: delete that branch on origin"}.\n${started.stderr.trim()}`);
    }
    if (!flag) linkSkills(dir);
    console.log(`[ok] '${id}' is yours.\nWork in: ${flag ? here : dir}`);
  },

  new([branch = ""]) {
    checkBranchName(branch);
    const dir = folderFor(branch);
    if (fs.existsSync(dir)) fail(`ERROR: ${dir} already exists.`);
    const base = freshBase();
    git(["worktree", "add", "--no-track", "-b", branch, dir, base]);
    linkSkills(dir);
    console.log(`[ok] ${branch} from ${base}\nWork in: ${dir}`);
  },

  status() {
    const branch = run("git", ["symbolic-ref", "--short", "HEAD"], here).stdout.trim() || "(no branch)";
    console.log(`Branch: ${branch}\nFolder: ${here}\nUnsaved files: ${lines(git(["status", "--porcelain"], here)).length}`);
    if (branch !== trunk && hasOrigin) {
      const pr = run("gh", ["pr", "view", branch, "--json", "number,state,url"], here);
      console.log(`Pull request: ${pr.status === 0 ? pr.stdout.trim() : "none found"}`);
    }
  },

  sync() {
    const branch = git(["symbolic-ref", "--short", "HEAD"], here);
    if (branch === trunk) {
      if (hasOrigin) git(["pull", "--ff-only", "origin", trunk], here);
      console.log(`[ok] ${trunk} is up to date.`);
      return;
    }
    const base = freshBase();
    git(["rebase", base], here);
    console.log(`[ok] Rebased ${branch} onto ${base}.`);
  },

  cleanup([branch, flag]) {
    if (!branch) fail("Usage: node scripts/worktree.mjs cleanup <branch> [--force-abandon]", 2);
    if ([trunk, "main", "master"].includes(branch)) fail(`ERROR: refusing to delete '${branch}'.`);
    const abandon = flag === "--force-abandon";
    const exists = gitOk(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    const dir = findWorktree(branch);
    if (dir === mainRoot) fail(`ERROR: '${branch}' is checked out in the main folder. Switch it to ${trunk} first.`);
    if (dir) {
      const rel = path.relative(dir, path.resolve(process.cwd()));
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
        fail(`ERROR: your current folder is inside '${dir}'. Run cleanup from ${mainRoot} instead.`);
      }
    }

    const pr = pullRequest(branch);
    const problems = [];
    if (pr.state !== "MERGED") problems.push(`The pull request isn't merged (state: ${pr.state}).`);
    else if (!pr.head) problems.push("Couldn't download the merged pull request to compare it with your branch.");

    const files = dir ? unsavedFiles(dir) : [];
    if (files.length) problems.push(`Files not committed:\n    ${files.join("\n    ")}`);

    // Compare with the pull request itself: after a squash merge the commits never appear on the trunk.
    const known = pr.state === "MERGED" && pr.head ? [pr.head] : ["--remotes", ...(gitOk(["rev-parse", "--verify", trunk]) ? [trunk] : [])];
    const commits = exists ? lines(git(["log", "--oneline", branch, "--not", ...known])) : [];
    if (commits.length) problems.push(`Commits that would be lost:\n    ${commits.join("\n    ")}`);

    if (problems.length) {
      console.error(`${abandon ? "Discarding" : "STOPPED: nothing was deleted"}: ${branch}`);
      for (const p of problems) console.error(`  - ${p}`);
      if (!abandon) {
        fail("Commit and push what matters. Use --force-abandon only when the user has agreed to lose what is listed.");
      }
    }

    // Without --force, git refuses to delete tracked/untracked changes; unsavedFiles() above also guards ignored files.
    if (dir) git(["worktree", "remove", ...(abandon ? ["--force"] : []), dir]);
    if (exists) git(["branch", "-D", branch]);
    if (hasOrigin && gitOk(["ls-remote", "--exit-code", "--heads", "origin", branch])) {
      // Only the clone that has the branch may release it: another person's work may not be pushed yet.
      if (abandon && exists && pr.state === "NOT FOUND" && isOnlyClaim(branch)) {
        const released = gitOk(["push", `--force-with-lease=refs/heads/${branch}:${git(["rev-parse", "FETCH_HEAD"])}`, "origin", `:refs/heads/${branch}`]);
        console.log(released ? `Released '${branch}'. It had no work on origin, so anyone can take it again.` : `WARNING: couldn't release origin/${branch}.`);
      } else if (pr.state !== "MERGED") console.log(`Kept origin/${branch}, because its pull request isn't merged. A todo with this ID stays taken until that branch is deleted.`);
      else if (!gitOk(["push", "origin", "--delete", branch])) console.error(`WARNING: couldn't delete origin/${branch}.`);
    }
    const current = run("git", ["symbolic-ref", "--short", "HEAD"], mainRoot).stdout.trim();
    if (hasOrigin && current === trunk && !gitOk(["pull", "--ff-only", "origin", trunk])) {
      console.error(`WARNING: couldn't update ${trunk}. Run \`git pull --ff-only\` yourself.`);
    }
    console.log(`[ok] Removed ${branch}.`);
  },

  list() {
    console.log(git(["worktree", "list"]));
  },
};

const [name, ...args] = process.argv.slice(2);
if (!commands[name]) fail("Usage: node scripts/worktree.mjs <todo|take|new|status|sync|cleanup|list> [args]", 2);
commands[name](args);
