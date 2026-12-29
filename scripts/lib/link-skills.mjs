/**
 * Makes .claude/skills show the shared .agents/skills. Antigravity and Codex read .agents/skills directly.
 *
 * Windows gets a junction only where Git tracks the link. Elsewhere the link would have to be ignored, and Git deletes
 * ignored files that are in the way of a checkout or pull. It follows junctions, so that would empty .agents/skills.
 * Those projects get a small file per skill that points to the real one.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const isWin = process.platform === "win32";
const POINTER_MARK = "<!-- Made by scripts/init-workflow.mjs. Edit the file below instead. -->";

function link(target, at) {
  if (isWin) fs.symlinkSync(target, at, "junction"); // needs no admin rights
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

function writePointer(shared, name, at) {
  const file = path.join(shared, name, "SKILL.md");
  if (!fs.existsSync(file)) return;
  const frontmatter = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/.exec(fs.readFileSync(file, "utf8"))?.[0] ?? `---\nname: ${name}\n---`;
  fs.mkdirSync(at, { recursive: true });
  const pointer = `Read \`.agents/skills/${name}/SKILL.md\` in the project folder and follow it. Paths in it start from its own folder.`;
  fs.writeFileSync(path.join(at, "SKILL.md"), `${frontmatter}\n${POINTER_MARK}\n${pointer}\n`);
}

/** True for a folder that holds only a pointer file. */
function isPointer(at) {
  const file = path.join(at, "SKILL.md");
  return fs.existsSync(file) && fs.readdirSync(at).length === 1 && fs.readFileSync(file, "utf8").includes(POINTER_MARK);
}

function tracksLink(root, rel) {
  const listed = spawnSync("git", ["ls-files", "-s", "--", rel], { cwd: root, encoding: "utf8", windowsHide: true }).stdout ?? "";
  return listed.split("\n").some((line) => line.startsWith("120000 ") && line.endsWith(`\t${rel}`));
}

function excludeFileOf(root) {
  const gitDir = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", windowsHide: true });
  return gitDir.status === 0 ? path.resolve(root, gitDir.stdout.trim(), "info", "exclude") : null;
}
const lineFor = (rel) => new RegExp(`^/?${rel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/?\\r?(?:\\n|$)`, "m");

/** Older kits excluded the whole folder, which also hid the project's own skills. */
function stopExcluding(root, rel) {
  const file = excludeFileOf(root);
  if (!file || !fs.existsSync(file)) return;
  const cur = fs.readFileSync(file, "utf8");
  if (lineFor(rel).test(cur)) fs.writeFileSync(file, cur.replace(lineFor(rel), ""));
}

function excludeIfUntracked(root, rel) {
  const tracked = spawnSync("git", ["ls-files", "--error-unmatch", rel], { cwd: root, windowsHide: true }).status === 0;
  if (tracked) {
    // On Windows, Git sees a tracked NTFS junction as modified unless skip-worktree is set.
    if (isWin) {
      spawnSync("git", ["update-index", "--skip-worktree", rel], { cwd: root, windowsHide: true });
      stopExcluding(root, rel);
    }
    return;
  }
  const excludeFile = excludeFileOf(root);
  if (!excludeFile) return;
  const cur = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, "utf8") : "";
  if (!lineFor(rel).test(cur)) {
    fs.mkdirSync(path.dirname(excludeFile), { recursive: true });
    fs.appendFileSync(excludeFile, `${cur && !cur.endsWith("\n") ? "\n" : ""}${rel}\n`);
  }
}

/** Returns the names that couldn't be linked because the project has its own skill with that name. */
export function linkSkills(root) {
  const shared = path.join(root, ".agents", "skills");
  const at = path.join(root, ".claude", "skills");
  if (!fs.existsSync(shared)) return []; // an older branch, for example
  fs.mkdirSync(path.dirname(at), { recursive: true });
  let stat = fs.lstatSync(at, { throwIfNoEntry: false });

  if (isWin && !stat?.isDirectory() && !tracksLink(root, ".claude/skills")) {
    if (stat?.isSymbolicLink() && fs.existsSync(at) && fs.realpathSync(at) !== fs.realpathSync(shared)) return [".claude/skills"];
    if (stat) removeLink(at);
    fs.mkdirSync(at);
    stopExcluding(root, ".claude/skills");
    stat = fs.lstatSync(at);
  }
  if (stat?.isDirectory()) {
    // The project already has Claude skills, or this is Windows without a tracked link. Add ours next to them.
    const conflicts = [];
    pruneLinks(at, shared);
    for (const name of fs.readdirSync(at)) {
      const dir = path.join(at, name);
      if (!fs.existsSync(path.join(shared, name)) && isPointer(dir)) fs.rmSync(dir, { recursive: true });
    }
    for (const entry of fs.readdirSync(shared, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      const src = path.join(shared, name);
      const dest = path.join(at, name);
      let destStat = fs.lstatSync(dest, { throwIfNoEntry: false });
      if (isWin && !tracksLink(root, `.claude/skills/${name}`)) {
        if (destStat?.isSymbolicLink() && (!fs.existsSync(dest) || fs.realpathSync(dest) === fs.realpathSync(src))) {
          removeLink(dest);
          destStat = undefined;
        }
        if (destStat && !isPointer(dest)) {
          conflicts.push(name);
          continue;
        }
        writePointer(shared, name, dest);
        excludeIfUntracked(root, `.claude/skills/${name}`);
        continue;
      }
      if (!destStat) {
        link(src, dest);
        excludeIfUntracked(root, `.claude/skills/${name}`);
      } else if (destStat.isSymbolicLink() && !fs.existsSync(dest)) {
        removeLink(dest);
        link(src, dest);
        excludeIfUntracked(root, `.claude/skills/${name}`);
      } else if (fs.realpathSync(dest) !== fs.realpathSync(src)) {
        conflicts.push(name);
      } else {
        excludeIfUntracked(root, `.claude/skills/${name}`);
      }
    }
    return conflicts;
  }
  if (stat?.isSymbolicLink() && fs.existsSync(at)) {
    if (fs.realpathSync(at) !== fs.realpathSync(shared)) return [".claude/skills"];
    excludeIfUntracked(root, ".claude/skills");
    return [];
  }
  if (stat) removeLink(at); // a broken link, junction, or the text file that Git for Windows leaves in place of a link
  link(shared, at);
  excludeIfUntracked(root, ".claude/skills");
  return [];
}
