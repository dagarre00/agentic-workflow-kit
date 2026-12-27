/** Makes .claude/skills show the shared .agents/skills. Antigravity and Codex read .agents/skills directly. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

function link(target, at) {
  if (process.platform === "win32") fs.symlinkSync(target, at, "junction"); // needs no admin rights
  else fs.symlinkSync(path.relative(path.dirname(at), target), at);
}

function removeLink(at) {
  try {
    fs.unlinkSync(at);
  } catch {
    fs.rmdirSync(at); // Windows NTFS directory junctions cannot be removed with unlinkSync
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
    for (const entry of fs.readdirSync(shared, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      const src = path.join(shared, name);
      const dest = path.join(at, name);
      const destStat = fs.lstatSync(dest, { throwIfNoEntry: false });
      if (!destStat) {
        link(src, dest);
      } else if (destStat.isSymbolicLink() && !fs.existsSync(dest)) {
        removeLink(dest);
        link(src, dest);
      } else if (fs.realpathSync(dest) !== fs.realpathSync(src)) {
        conflicts.push(name);
      }
    }
    return conflicts;
  }
  if (stat?.isSymbolicLink() && fs.existsSync(at)) {
    return fs.realpathSync(at) === fs.realpathSync(shared) ? [] : [".claude/skills"];
  }
  if (stat) removeLink(at); // a broken link, junction, or the text file that Git for Windows leaves in place of a link
  link(shared, at);
  if (process.platform === "win32") {
    // Git sees a tracked junction as changed, or an untracked junction as duplicate skill files.
    const tracked = spawnSync("git", ["ls-files", "--error-unmatch", ".claude/skills"], { cwd: root, windowsHide: true }).status === 0;
    if (tracked) {
      spawnSync("git", ["update-index", "--skip-worktree", ".claude/skills"], { cwd: root, windowsHide: true });
    } else {
      const gitDir = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", windowsHide: true });
      if (gitDir.status === 0) {
        const excludeFile = path.resolve(root, gitDir.stdout.trim(), "info", "exclude");
        const cur = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, "utf8") : "";
        if (!/^\/?\.claude\/skills\/?$/m.test(cur)) {
          fs.mkdirSync(path.dirname(excludeFile), { recursive: true });
          fs.appendFileSync(excludeFile, `${cur && !cur.endsWith("\n") ? "\n" : ""}.claude/skills\n`);
        }
      }
    }
  }
  return [];
}
