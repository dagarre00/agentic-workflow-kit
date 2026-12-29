/** Makes .claude/skills show the shared .agents/skills. Antigravity and Codex read .agents/skills directly. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

function link(target, at) {
  if (process.platform === "win32") fs.symlinkSync(target, at, "junction"); // needs no admin rights
  else fs.symlinkSync(path.relative(path.dirname(at), target), at);
}

export function removeLink(at) {
  try {
    fs.unlinkSync(at);
  } catch {
    fs.rmdirSync(at); // Windows NTFS directory junctions cannot be removed with unlinkSync
  }
}

/** Removes links in `dir` that point at skills no longer in `shared`. */
export function pruneLinks(dir, shared) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (!entry.isSymbolicLink() || fs.existsSync(at)) continue;
    if (path.dirname(path.resolve(dir, fs.readlinkSync(at))) === path.resolve(shared)) removeLink(at);
  }
}

/** Keeps the link out of `git status` and `git add`. */
function hideFromGit(root, rel) {
  const tracked = spawnSync("git", ["ls-files", "--error-unmatch", rel], { cwd: root, windowsHide: true }).status === 0;
  if (tracked) {
    if (process.platform !== "win32") return;
    // On Windows, Git sees a tracked NTFS junction as modified unless skip-worktree is set. `git add .` would still
    // stage copies of the files behind it, so it is excluded below too.
    spawnSync("git", ["update-index", "--skip-worktree", rel], { cwd: root, windowsHide: true });
  }
  const gitDir = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", windowsHide: true });
  if (gitDir.status !== 0) return;
  const excludeFile = path.resolve(root, gitDir.stdout.trim(), "info", "exclude");
  const cur = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, "utf8") : "";
  const escaped = rel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!new RegExp(`^/?${escaped}/?$`, "m").test(cur)) {
    fs.mkdirSync(path.dirname(excludeFile), { recursive: true });
    fs.appendFileSync(excludeFile, `${cur && !cur.endsWith("\n") ? "\n" : ""}${rel}\n`);
  }
}

/** Returns the names that couldn't be linked because the project has its own skill with that name. */
export function linkSkills(root) {
  const shared = path.join(root, ".agents", "skills");
  const at = path.join(root, ".claude", "skills");
  fs.mkdirSync(path.dirname(at), { recursive: true });
  const stat = fs.lstatSync(at, { throwIfNoEntry: false });

  if (stat?.isDirectory()) {
    // The project already has Claude skills. Add ours next to them.
    const conflicts = [];
    pruneLinks(at, shared);
    for (const entry of fs.readdirSync(shared, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      const src = path.join(shared, name);
      const dest = path.join(at, name);
      const destStat = fs.lstatSync(dest, { throwIfNoEntry: false });
      if (!destStat) {
        link(src, dest);
        hideFromGit(root, `.claude/skills/${name}`);
      } else if (destStat.isSymbolicLink() && !fs.existsSync(dest)) {
        removeLink(dest);
        link(src, dest);
        hideFromGit(root, `.claude/skills/${name}`);
      } else if (fs.realpathSync(dest) !== fs.realpathSync(src)) {
        conflicts.push(name);
      } else {
        hideFromGit(root, `.claude/skills/${name}`);
      }
    }
    return conflicts;
  }
  if (stat?.isSymbolicLink() && fs.existsSync(at)) {
    if (fs.realpathSync(at) !== fs.realpathSync(shared)) return [".claude/skills"];
    hideFromGit(root, ".claude/skills");
    return [];
  }
  if (stat) removeLink(at); // a broken link, junction, or the text file that Git for Windows leaves in place of a link
  link(shared, at);
  hideFromGit(root, ".claude/skills");
  return [];
}
