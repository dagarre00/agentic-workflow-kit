/** Makes .claude/skills show the shared .agents/skills. Antigravity and Codex read .agents/skills directly. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

function link(target, at) {
  if (process.platform === "win32") fs.symlinkSync(target, at, "junction"); // needs no admin rights
  else fs.symlinkSync(path.relative(path.dirname(at), target), at);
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
    for (const name of fs.readdirSync(shared)) {
      const dest = path.join(at, name);
      if (!fs.lstatSync(dest, { throwIfNoEntry: false })) link(path.join(shared, name), dest);
      else if (fs.realpathSync(dest) !== fs.realpathSync(path.join(shared, name))) conflicts.push(name);
    }
    return conflicts;
  }
  if (stat?.isSymbolicLink() && fs.existsSync(at)) return [];
  if (stat) fs.unlinkSync(at); // a broken link, or the text file that Git for Windows leaves in place of a link
  link(shared, at);
  if (process.platform === "win32") {
    // Git sees a junction as a changed file, so keep it out of `git status`.
    spawnSync("git", ["update-index", "--skip-worktree", ".claude/skills"], { cwd: root, windowsHide: true });
  }
  return [];
}
