#!/usr/bin/env node
/**
 * Adds or upgrades the kit in an existing project. Updates files the project never edited, merges shared configs,
 * removes unedited files the kit no longer has, and leaves customized files alone. An upgrade never touches docs/wiki.
 * Usage: node scripts/install.mjs <project-folder> [--dry-run]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const kit = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const folder = args.find((a) => !a.startsWith("--"));

function stop(message) {
  console.error(message);
  process.exit(2);
}

if (!folder) stop("Usage: node scripts/install.mjs <project-folder> [--dry-run]");
const gitTop = (dir) => spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8", windowsHide: true }).stdout?.trim();
const top = fs.existsSync(folder) && gitTop(folder);
if (!top) stop(`ERROR: ${folder} isn't a Git repository.`);
const target = path.resolve(top);
if (target === kit) stop("ERROR: that is the kit itself.");

// List tracked kit files only, so local scratch/untracked files (e.g. docs/raw/) are never copied.
const listed = spawnSync("git", ["ls-files", "-z"], { cwd: kit, encoding: "utf8", windowsHide: true });
if (listed.status !== 0) stop("ERROR: run this from a Git clone of the kit.");

const kitCommit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: kit, encoding: "utf8", windowsHide: true }).stdout?.trim() || null;
const done = { added: [], updated: [], merged: [], unchanged: [], removed: [], yours: [] };
const read = (file) => fs.readFileSync(file, "utf8");
const normalizeEol = (text) => text.replace(/\r\n/g, "\n");
const stripKitOnly = (text) => `${normalizeEol(text).replace(/\n?<!-- kit-only:start -->[\s\S]*?<!-- kit-only:end -->\n?/g, "\n").trimEnd()}\n`;

function hashBuffer(buf) {
  const data = buf.includes(0) ? buf : Buffer.from(normalizeEol(buf.toString("utf8")), "utf8");
  return `sha256:${crypto.createHash("sha256").update(data).digest("hex")}`;
}
const hashText = (text) => hashBuffer(Buffer.from(text, "utf8"));

function gitBlobSha(buf) {
  return crypto.createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
}

/** Historical git blob SHAs per path in this kit clone, so pre-manifest installs can still upgrade cleanly. */
function loadKitHistoryBlobs() {
  const res = spawnSync("git", ["log", "--raw", "--no-abbrev", "--format="], {
    cwd: kit,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  const map = new Map();
  if (res.status !== 0) return map;
  const add = (rel, sha) => {
    if (!sha || /^0+$/.test(sha)) return;
    if (!map.has(rel)) map.set(rel, new Set());
    map.get(rel).add(sha);
  };
  for (const line of res.stdout.split(/\r?\n/)) {
    const m = /^:\d+ \d+ ([0-9a-f]{40}) ([0-9a-f]{40}) ([A-Z]\d*)\t(.+)$/.exec(line);
    if (!m) continue;
    const [, oldSha, newSha, status, pathPart] = m;
    const parts = pathPart.split("\t");
    if (status.startsWith("R") || status.startsWith("C")) {
      add(parts[0], oldSha);
      add(parts[1], newSha);
    } else {
      add(parts[0], oldSha);
      add(parts[0], newSha);
    }
  }
  return map;
}

function matchesKitHistory(rel, buf, history) {
  const known = history.get(rel);
  if (!known?.size) return false;
  if (known.has(gitBlobSha(buf))) return true;
  if (!buf.includes(0)) {
    const lf = Buffer.from(normalizeEol(buf.toString("utf8")), "utf8");
    if (known.has(gitBlobSha(lf))) return true;
  }
  return false;
}

const MANIFEST_REL = ".agents/kit-manifest.json";
const manifestPath = path.join(target, MANIFEST_REL);
let prevManifest = null;
if (fs.existsSync(manifestPath)) {
  try { prevManifest = JSON.parse(read(manifestPath)); } catch { prevManifest = null; }
}
const kitHistory = loadKitHistoryBlobs();
const nextManifestFiles = { ...(prevManifest?.files || {}) };

function isUnedited(rel) {
  const buf = fs.readFileSync(path.join(target, rel));
  return prevManifest?.files?.[rel] === hashBuffer(buf) || matchesKitHistory(rel, buf, kitHistory);
}
const inTarget = (rel) => fs.lstatSync(path.join(target, rel), { throwIfNoEntry: false });
// A project made with "Use this template" has the kit, but no manifest.
const isUpgrade = Boolean(prevManifest) || Boolean(inTarget(".agents/hooks/pre_tool_use.mjs"));
// After the first install the wiki belongs to the project, so an upgrade must not add, change or remove its pages.
const wikiIsTheirs = isUpgrade && Boolean(inTarget("docs/wiki/index.md"));

function write(rel, text) {
  if (dryRun) return;
  fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
  fs.writeFileSync(path.join(target, rel), text);
}

const START = "<!-- agentic-workflow-kit:start -->";
const END = "<!-- agentic-workflow-kit:end -->";
const append = (theirs, addition) => `${theirs.trimEnd()}\n\n${addition.trim()}\n`;

/** True for a hook, or a group of hooks, that runs the kit's guard. Antigravity starts it in .agents/, so its path is `./hooks/`. */
const isKitHook = (value) => /(?:\.agents|[\s"']\.)\/hooks\/pre_tool_use\.mjs/.test(JSON.stringify(value ?? null));

/** Puts the kit's current hook where the project has an older one, and keeps the project's own hooks. */
function mergeHookArray(theirs, ours) {
  const kitGroup = ours.find(isKitHook);
  const out = [];
  for (const item of theirs) {
    if (!isKitHook(item)) {
      out.push(item);
      continue;
    }
    if (!out.includes(kitGroup)) out.push(kitGroup);
    const own = Array.isArray(item?.hooks) ? item.hooks.filter((hook) => !isKitHook(hook)) : [];
    if (own.length) out.push({ ...item, hooks: own });
  }
  if (!out.includes(kitGroup)) out.push(kitGroup);
  const seen = new Set(out.map((v) => JSON.stringify(v)));
  return [...out, ...ours.filter((v) => !isKitHook(v) && !seen.has(JSON.stringify(v)))];
}

/** Adds missing keys and list items. Replaces the kit's own hook entries in place instead of duplicating them. */
function mergeJson(theirs, ours) {
  if (Array.isArray(theirs) && Array.isArray(ours)) {
    if (ours.some(isKitHook)) return mergeHookArray(theirs, ours);
    const seen = new Set(theirs.map((v) => JSON.stringify(v)));
    return [...theirs, ...ours.filter((v) => !seen.has(JSON.stringify(v)))];
  }
  const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (!isObject(theirs) || !isObject(ours)) return theirs;
  const out = { ...theirs };
  for (const [key, value] of Object.entries(ours)) out[key] = key in theirs ? mergeJson(theirs[key], value) : value;
  return out;
}

function mergeJsonFile(theirsText, oursText) {
  const theirs = JSON.parse(theirsText);
  const merged = mergeJson(theirs, JSON.parse(oursText));
  return JSON.stringify(merged) === JSON.stringify(theirs) ? theirsText : `${JSON.stringify(merged, null, 2)}\n`;
}

const KIT_GITIGNORE = [
  ".tmp/",
  ".worktrees/",
  ".env",
  ".env.*",
  "!.env.example",
  "*.pem",
  "*.key",
  ".claude/settings.local.json",
  "CLAUDE.local.md",
  ".codex/config.local.toml",
].join("\n");

function addLines(theirs, ours) {
  const have = new Set(theirs.split(/\r?\n/).map((l) => l.trim()));
  const missing = ours
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !have.has(l));
  return missing.length ? append(theirs, `# agentic-workflow-kit\n${missing.join("\n")}`) : theirs;
}

function mergeGitignore(theirs) {
  const have = new Set(theirs.split(/\r?\n/).map((l) => l.trim()));
  const missing = KIT_GITIGNORE
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !have.has(l));
  // If .env.* is newly added after an existing !.env.example, re-emit !.env.example after it so Git still tracks .env.example.
  if (missing.includes(".env.*") && !missing.includes("!.env.example")) {
    missing.splice(missing.indexOf(".env.*") + 1, 0, "!.env.example");
  }
  return missing.length ? append(theirs, `# agentic-workflow-kit\n${missing.join("\n")}`) : theirs;
}

/** True when `text` is the AGENTS.md of some earlier kit version, unedited. */
function isPastAgentsMd(text) {
  return [...(kitHistory.get("AGENTS.md") ?? [])].some((sha) => {
    const past = spawnSync("git", ["cat-file", "blob", sha], { cwd: kit, encoding: "utf8", windowsHide: true });
    return past.status === 0 && [normalizeEol(past.stdout), stripKitOnly(past.stdout)].some((old) => old.trim() === normalizeEol(text).trim());
  });
}

function mergeAgentsMd(theirs, ours) {
  const cleanOurs = stripKitOnly(ours);
  if (prevManifest?.files?.["AGENTS.md"] === hashText(theirs) || isPastAgentsMd(theirs)) return cleanOurs;
  const [from, to] = [theirs.indexOf(START), theirs.indexOf(END)];
  const block = from >= 0 && to > from ? theirs.slice(from + START.length, to) : "";
  if (block && isPastAgentsMd(block)) {
    const fresh = `\n${cleanOurs.trim()}\n`;
    return theirs.slice(0, from + START.length) + (theirs.includes("\r\n") ? fresh.replace(/\n/g, "\r\n") : fresh) + theirs.slice(to);
  }
  if (theirs.includes(START) || theirs.includes("node scripts/run-quiet.mjs")) return theirs;
  return append(theirs, `${START}\n${cleanOurs.trim()}\n${END}`);
}

const MERGERS = {
  "AGENTS.md": mergeAgentsMd,
  "CLAUDE.md": (theirs) => (/^@AGENTS\.md$/m.test(theirs) ? theirs : append(theirs, "@AGENTS.md")),
  ".gitignore": mergeGitignore,
  ".gitattributes": addLines,
  ".claude/settings.json": mergeJsonFile,
  ".agents/hooks.json": mergeJsonFile,
  ".codex/hooks.json": mergeJsonFile,
};

const SKIP = /^(README\.md|LICENSE.*|\.claude\/skills|\.agents\/kit-manifest\.json|docs\/raw\/interviews\/\d.*|docs\/wiki\/decisions\/ADR-\d+.*\.md)$/;

const kitFiles = listed.stdout.split("\0").filter((f) => f && !SKIP.test(f) && fs.existsSync(path.join(kit, f)));
const configTexts = [];
const mergedTexts = new Map();
for (const rel of kitFiles) {
  if (wikiIsTheirs && rel.startsWith("docs/wiki/")) continue;
  const from = path.join(kit, rel);
  const to = path.join(target, rel);
  const toStat = fs.lstatSync(to, { throwIfNoEntry: false });
  const installedBuf = rel === "AGENTS.md" ? Buffer.from(stripKitOnly(read(from)), "utf8") : fs.readFileSync(from);
  const installedHash = hashBuffer(installedBuf);

  if (!toStat) {
    if (!dryRun) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      if (rel === "AGENTS.md") fs.writeFileSync(to, installedBuf);
      else fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    }
    nextManifestFiles[rel] = installedHash;
    done.added.push(rel);
    continue;
  }

  if (toStat.isSymbolicLink()) {
    const agentsPath = path.join(target, "AGENTS.md");
    if (rel === "CLAUDE.md" && fs.existsSync(to) && fs.existsSync(agentsPath) && fs.realpathSync(to) === fs.realpathSync(agentsPath)) {
      done.unchanged.push(rel);
    } else {
      done.yours.push(`${rel} (symlink left alone)`);
    }
    continue;
  }

  const targetBuf = fs.readFileSync(to);
  const targetHash = hashBuffer(targetBuf);
  if (rel === "AGENTS.md" ? stripKitOnly(read(from)) === normalizeEol(read(to)) : targetBuf.equals(installedBuf) || targetHash === installedHash) {
    nextManifestFiles[rel] = installedHash;
    done.unchanged.push(rel);
  } else if (MERGERS[rel]) {
    try {
      const merged = MERGERS[rel](read(to), read(from));
      configTexts.push(merged);
      mergedTexts.set(rel, merged);
      if (rel === "AGENTS.md" && !normalizeEol(merged).includes(stripKitOnly(read(from)).trim())) {
        done.yours.push(`${rel} (its kit rules are edited or old, so compare them with the kit's)`);
      } else if (merged === read(to)) done.unchanged.push(rel);
      else {
        write(rel, merged);
        if (normalizeEol(merged) === normalizeEol(installedBuf.toString("utf8"))) {
          nextManifestFiles[rel] = installedHash;
        }
        done.merged.push(rel);
      }
    } catch (error) {
      configTexts.push(read(to));
      done.yours.push(`${rel} (couldn't merge: ${error.message})`);
    }
  } else if (isUnedited(rel)) {
    if (!dryRun) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
    nextManifestFiles[rel] = installedHash;
    done.updated.push(rel);
  } else {
    done.yours.push(rel);
  }
}

/** Tooling files that earlier kits installed and this one doesn't have. A skill goes or stays as a whole folder. */
const retired = new Map();
for (const rel of new Set([...Object.keys(prevManifest?.files ?? {}), ...kitHistory.keys()])) {
  // The manifest is a file in the project, so accept only plain paths inside the kit's own folders.
  if (!/^(\.agents|scripts)\//.test(rel) || rel.split(/[\\/]/).includes("..") || fs.existsSync(path.join(kit, rel)) || !inTarget(rel)?.isFile()) continue;
  const unit = /^\.agents\/skills\/[^/]+/.exec(rel)?.[0] ?? rel;
  retired.set(unit, [...(retired.get(unit) ?? []), rel]);
}
const uneditedRetired = new Set([...retired.values()].flat().filter(isUnedited));
const leftAlone = new Set(done.yours.map((entry) => entry.split(" ")[0]));
const keptRetired = new Set();
const found = new Map();
/** The project's own files that mention `name`. Kit files don't count, because this run has replaced or will remove them. */
function mentions(name) {
  if (!found.has(name)) {
    // These settings stop a user's own Git config from breaking the search. Exit code 1 means nothing was found.
    const search = ["-c", "submodule.recurse=false", "grep", "--no-color", "-lzIF", "--untracked", "-e", name];
    const res = spawnSync("git", search, { cwd: target, encoding: "utf8", windowsHide: true });
    found.set(name, res.status === 0 || res.status === 1 ? res.stdout.split("\0") : ["something (couldn't search the project)"]);
  }
  return found.get(name).filter((rel) => {
    // docs/raw/ holds sources that must never be edited, so what they mention doesn't matter.
    if (!rel || rel === MANIFEST_REL || rel.startsWith("docs/raw/") || (uneditedRetired.has(rel) && !keptRetired.has(rel))) return false;
    if (mergedTexts.has(rel)) return mergedTexts.get(rel).includes(name);
    return !kitFiles.includes(rel) || leftAlone.has(rel) || (wikiIsTheirs && rel.startsWith("docs/wiki/"));
  });
}
/** Code that uses a retired unit and would break without it. Docs only need updating. */
const callers = (unit, files) => mentions(path.basename(unit)).filter((rel) => !/\.(md|mdx|txt)$/i.test(rel) && !files.includes(rel));
// A kept script may call another one, so repeat until no more are kept.
for (let size = -1; size !== keptRetired.size; ) {
  size = keptRetired.size;
  for (const [unit, files] of retired) if (callers(unit, files).length) for (const rel of files) keptRetired.add(rel);
}
const outdated = [];
for (const [unit, files] of retired) {
  const dir = path.join(target, unit);
  const isSkill = files[0] !== unit;
  const inSkill = () => fs.readdirSync(dir, { recursive: true }).map((name) => `${unit}/${name.replace(/\\/g, "/")}`);
  const onDisk = isSkill ? inSkill().filter((rel) => !inTarget(rel).isDirectory()) : files;
  const skillGone = isSkill && !fs.existsSync(path.join(kit, unit, "SKILL.md"));
  const usedIn = mentions(path.basename(unit));
  const code = callers(unit, files);
  const inUse = code.length > 0 || configTexts.some((text) => text.includes(path.basename(unit)));
  if (inUse || (skillGone && onDisk.some((rel) => !files.includes(rel))) || !files.every(isUnedited)) {
    done.yours.push(`${unit} (no longer part of the kit, but yours is edited or still in use${code.length ? ` by ${code.join(", ")}` : ""})`);
    continue;
  }
  if (!dryRun) {
    for (const rel of files) fs.rmSync(path.join(target, rel));
    if (skillGone) fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const rel of files) delete nextManifestFiles[rel];
  done.removed.push(unit);
  if (usedIn.length) outdated.push(`${path.basename(unit)}: ${usedIn.join(", ")}`);
}

const sortedFiles = Object.fromEntries(Object.entries(nextManifestFiles).sort(([a], [b]) => a.localeCompare(b)));
const manifestJson = `${JSON.stringify({ schema: 1, kitCommit, files: sortedFiles }, null, 2)}\n`;
if (!dryRun && (!fs.existsSync(manifestPath) || read(manifestPath) !== manifestJson)) {
  write(MANIFEST_REL, manifestJson);
}

const parts = [`${dryRun ? "Would add" : "Added"} ${done.added.length} file(s).`];
if (done.updated.length) parts.push(`${dryRun ? "Would update" : "Updated"} ${done.updated.length} unedited kit file(s).`);
parts.push(`Already there: ${done.unchanged.length}.`);
console.log(parts.join(" "));
if (done.merged.length) console.log(`${dryRun ? "Would merge into" : "Merged into"}: ${done.merged.join(", ")}`);
if (done.removed.length) console.log(`${dryRun ? "Would remove" : "Removed"} (no longer part of the kit): ${done.removed.join(", ")}`);
if (outdated.length) console.log(`Your docs still mention what was removed, so update them:\n  ${outdated.join("\n  ")}`);
if (done.yours.length) {
  console.log(`Left alone because yours is different (compare with ${kit}):`);
  for (const f of done.yours) console.log(`  ${f}`);
}
console.log(dryRun ? "Nothing was changed." : `Next, in ${target}:\n  git diff\n  node scripts/init-workflow.mjs`);
