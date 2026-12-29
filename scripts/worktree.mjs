#!/usr/bin/env node
/**
 * One branch and one folder per task.
 * Usage:
 *   node scripts/worktree.mjs todo                 lists docs/wiki/todo.md on origin, and who has taken what
 *   node scripts/worktree.mjs take <id> [--here] [--new]
 *       claims a todo for this clone and starts its branch. --here uses the current folder. --new allows an ID that isn't listed.
 *   node scripts/worktree.mjs new <type>/<slug>
 *   node scripts/worktree.mjs status | sync | list
 *   node scripts/worktree.mjs cleanup <branch> [--force-abandon]
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { linkSkills, removeLink } from "./lib/link-skills.mjs";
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
      // The pointer file that link-skills.mjs writes on Windows. Not imported, because an upgrade can leave an older link-skills.mjs.
      const isSkillFile = parts.length === 4 && parts[3] === "SKILL.md";
      if (isSkillFile && fs.readFileSync(path.join(dir, posix), "utf8").includes("<!-- Made by scripts/init-workflow.mjs.")) return true;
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
  const dirty = lines(git(["-c", "core.quotePath=false", "status", "--porcelain", "--untracked-files=all"], dir))
    // On Windows, Git also lists the files behind the skills link. They are the ones in .agents/skills, seen twice.
    .filter((line) => !(line.startsWith("?? ") && isManagedSkillLink(dir, line.slice(3))));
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

/**
 * Git for Windows can follow a junction when it deletes a worktree, which deletes files outside it, or leave the folder behind.
 * Unlinking them first means only the worktree's own files go. Git deletes the links it tracks itself.
 */
function unlinkJunctions(dir) {
  const tracked = new Set(git(["ls-files", "-z"], dir).split("\0"));
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      // Windows also lists online-only cloud files as links, so check again before removing one.
      if (!entry.isSymbolicLink() || !fs.lstatSync(full).isSymbolicLink()) continue;
      const rel = path.relative(dir, full).replace(/\\/g, "/");
      if (!tracked.has(rel) || isManagedSkillLink(dir, rel)) removeLink(full);
    }
  };
  walk(dir);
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

/** The todos on origin's trunk, or null if it has no todo file. Never uses an old copy: that could offer something already finished. */
function sharedTodos() {
  if (!hasOrigin) fail("ERROR: todos are claimed on origin, and this repository has no origin.");
  if (!gitOk(["fetch", "origin", trunk])) fail("ERROR: couldn't reach origin, so there is no way to tell what is taken. Nothing was claimed.");
  const file = run("git", ["show", `origin/${trunk}:${TODO_FILE}`], mainRoot);
  return file.status === 0 ? parseTodos(file.stdout) : null;
}

/** Branch names on origin that could be todos, with their commits. */
function originBranches() {
  const found = lines(git(["ls-remote", "--heads", "origin"])).map((line) => line.split("\t"));
  return new Map(found.map(([sha, ref]) => [ref.replace("refs/heads/", ""), sha]).filter(([name]) => isBranchName(name)));
}

/** Downloads commits without moving origin/* refs, because `git push --force-with-lease` relies on those. */
function download(branches) {
  if (branches.length) run("git", ["fetch", "--refmap=", "origin", ...branches.map((name) => `refs/heads/${name}`)], mainRoot);
}

/** Who last worked on a downloaded commit, and when. */
const holder = (sha) => run("git", ["log", "-1", "--format=%an, %ar", sha], mainRoot).stdout.trim() || "unknown";

/** True when the commit `tip` of the branch on origin changes no files, so it is only a claim. */
function isOnlyClaim(branch, tip) {
  if (!gitOk(["fetch", "origin", trunk]) || !gitOk(["fetch", "origin", `refs/heads/${branch}`])) return false;
  return gitOk(["diff", "--quiet", `origin/${trunk}...${tip}`]);
}

/**
 * Only the clone that took a todo may release it: having a copy of the branch isn't enough. So `take` notes the claim's random key
 * in this clone, and Git drops the note with the branch. Origin's branch must hold that key too, because an ID can be used again.
 */
const claimNote = (branch) => `branch.${branch}.claimed`;
const notedClaim = (branch) => run("git", ["config", "--get", claimNote(branch)], mainRoot).stdout.trim();
function isClaimedHere(branch, tip) {
  const key = notedClaim(branch);
  if (!key || !tip) return false;
  download([branch]);
  return lines(run("git", ["log", "--format=%B", tip, "--not", `origin/${trunk}`], mainRoot).stdout).includes(`Claim: ${key}`);
}

const claimSubject = (id) => `chore: take ${id}`;

const commands = {
  todo() {
    const todos = sharedTodos() ?? [];
    if (!todos.length) console.log(`No todos in ${TODO_FILE} on ${trunk}.`);
    const branches = originBranches();
    download([...branches.keys()]);
    for (const { id, text } of todos) {
      if (!id) console.log(`[no ID, so it can't be taken] ${text}`);
      else console.log(`${branches.has(id) ? `[taken: ${holder(branches.get(id))}]` : "[free]"} ${id}: ${text}`);
    }
    // Work claimed with --new. Other branches aren't claims, so they aren't listed.
    const listed = new Set(todos.map((todo) => todo.id));
    for (const [id, sha] of branches) {
      if (listed.has(id)) continue;
      const subjects = run("git", ["log", "--format=%s", sha, "--not", `origin/${trunk}`], mainRoot).stdout;
      if (lines(subjects).includes(claimSubject(id))) console.log(`[taken: ${holder(sha)}] ${id} (not in the list)`);
    }
  },

  take([id = "", ...flags]) {
    checkBranchName(id);
    if (flags.some((flag) => !["--here", "--new"].includes(flag))) fail("Usage: node scripts/worktree.mjs take <id> [--here] [--new]", 2);
    const inPlace = flags.includes("--here");
    const isListed = Boolean(sharedTodos()?.some((todo) => todo.id === id));
    if (!isListed && !flags.includes("--new")) {
      fail(
        `ERROR: '${id}' isn't in ${TODO_FILE} on ${trunk}. It may be finished, or its pull request isn't merged yet. ` +
        "If the user wants to start something new, add --new."
      );
    }
    const dir = folderFor(id);
    // Check everything that could stop the branch from starting before claiming it.
    const failTaken = (sha) => {
      download([id]);
      fail(`TAKEN: '${id}' (${holder(sha)}). Pick another one: node scripts/worktree.mjs todo`);
    };
    if (gitOk(["show-ref", "--verify", "--quiet", `refs/heads/${id}`])) {
      const sha = originBranches().get(id);
      if (!sha) {
        fail(
          `ERROR: this clone has a branch '${id}', but it isn't claimed on origin, so someone else could start it too. ` +
          `Rename that branch or clean it up, then take '${id}' again.`
        );
      }
      if (!isClaimedHere(id, sha)) failTaken(sha);
      fail(`ERROR: this clone has already taken '${id}'. Continue there: ${findWorktree(id) ?? `git checkout ${id}`}`);
    }
    if (inPlace && git(["status", "--porcelain"], here)) {
      fail("ERROR: this folder has uncommitted changes. Commit them first, or leave out --here to get a separate folder.");
    }
    if (!inPlace && fs.existsSync(dir)) fail(`ERROR: ${dir} already exists.`);

    // The random key makes every claim a different commit, even for one person on two computers in the same second.
    const key = randomUUID();
    const claim = git(["commit-tree", `origin/${trunk}^{tree}`, "-p", `origin/${trunk}`, "-m", claimSubject(id), "-m", `Claim: ${key}`]);
    // The empty lease means "only if this branch doesn't exist". Origin checks that itself, so only one claim can win.
    const pushed = run("git", ["push", `--force-with-lease=refs/heads/${id}:`, "origin", `${claim}:refs/heads/${id}`], mainRoot);
    if (pushed.status !== 0) {
      const sha = originBranches().get(id);
      if (!sha) fail(`ERROR: couldn't claim '${id}'.\n${pushed.stderr.trim()}`);
      // If it is our own commit, origin accepted the claim and only the answer got lost.
      if (sha !== claim) failTaken(sha);
    }

    const start = inPlace ? ["checkout", "--no-track", "-b", id, claim] : ["worktree", "add", "--no-track", "-b", id, dir, claim];
    const started = run("git", start, inPlace ? here : mainRoot);
    if (started.status !== 0) {
      const released = gitOk(["push", `--force-with-lease=refs/heads/${id}:${claim}`, "origin", `:refs/heads/${id}`]);
      fail(`ERROR: couldn't start '${id}', and the claim was ${released ? "released" : "NOT released: delete that branch on origin"}.\n${started.stderr.trim()}`);
    }
    if (!gitOk(["config", claimNote(id), key])) console.error(`WARNING: couldn't record the claim in this clone, so cleanup won't release it.`);
    if (!inPlace) linkSkills(dir);
    console.log(`[ok] '${id}' is yours.\nWork in: ${inPlace ? here : dir}`);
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

    const onOrigin = hasOrigin ? run("git", ["ls-remote", "origin", `refs/heads/${branch}`], mainRoot) : null;
    if (notedClaim(branch) && onOrigin?.status !== 0) fail(`ERROR: couldn't reach origin, so the claim on '${branch}' can't be released. Nothing was deleted.`);
    const tip = onOrigin?.status === 0 ? onOrigin.stdout.split("\t")[0] : "";
    const claimed = isClaimedHere(branch, tip);
    const isMerged = pr.state === "MERGED" && pr.head === tip;
    if (tip && claimed && !isMerged) problems.push("This clone has claimed it as a todo. If no work was pushed, the claim is released and anyone can take it.");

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
    if (dir && process.platform === "win32") unlinkJunctions(dir);
    if (dir) git(["worktree", "remove", ...(abandon ? ["--force"] : []), dir]);
    if (exists) git(["branch", "-D", branch]);
    if (tip) {
      // A merged ID can be used again, so `tip` may be someone's new work. The lease makes origin refuse if it changed after we looked.
      const deleteTip = () => gitOk(["push", `--force-with-lease=refs/heads/${branch}:${tip}`, "origin", `:refs/heads/${branch}`]);
      if (isMerged) {
        if (!deleteTip()) console.error(`WARNING: couldn't delete origin/${branch}.`);
      } else if (abandon && claimed && pr.state !== "OPEN" && isOnlyClaim(branch, tip)) {
        if (deleteTip()) console.log(`Released '${branch}'. It had no work on origin, so anyone can take it again.`);
        else console.log(`WARNING: origin refused to delete '${branch}', so it stays taken until a person deletes that branch on GitHub.`);
      } else {
        const why = pr.state === "MERGED" ? "it isn't the version that was merged" : "its pull request isn't merged";
        console.log(`Kept origin/${branch}, because ${why}. A todo with this ID stays taken until that branch is deleted.`);
      }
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
