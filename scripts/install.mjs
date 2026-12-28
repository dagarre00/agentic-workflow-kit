#!/usr/bin/env node
/**
 * Adds or upgrades the kit in an existing project. Updates files the project never edited, merges shared configs,
 * and leaves customized files alone.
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
const done = { added: [], updated: [], merged: [], unchanged: [], yours: [] };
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

function write(rel, text) {
  if (dryRun) return;
  fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
  fs.writeFileSync(path.join(target, rel), text);
}

const START = "<!-- agentic-workflow-kit:start -->";
const END = "<!-- agentic-workflow-kit:end -->";
const append = (theirs, addition) => `${theirs.trimEnd()}\n\n${addition.trim()}\n`;

function kitHookId(value) {
  if (typeof value === "string") {
    const m = /\b(pre_tool_use|context_watchdog)\.(?:mjs|py)\b/.exec(value);
    return m ? m[1] : null;
  }
  if (!value || typeof value !== "object") return null;
  for (const v of Object.values(value)) {
    const id = kitHookId(v);
    if (id) return id;
  }
  return null;
}

function mergeHookArray(theirs, ours) {
  const oursById = new Map();
  for (const item of ours) {
    const id = kitHookId(item);
    if (id) oursById.set(id, item);
  }
  const placed = new Set();
  const out = [];
  for (const item of theirs) {
    const id = kitHookId(item);
    if (id && oursById.has(id)) {
      if (!placed.has(id)) {
        out.push(oursById.get(id));
        placed.add(id);
      }
      if (Array.isArray(item?.hooks)) {
        const extra = item.hooks.filter((h) => !kitHookId(h));
        if (extra.length) out.push({ ...item, hooks: extra });
      }
      continue;
    }
    out.push(item);
  }
  const seen = new Set(out.map((v) => JSON.stringify(v)));
  for (const item of ours) {
    const id = kitHookId(item);
    if (id && placed.has(id)) continue;
    const key = JSON.stringify(item);
    if (!seen.has(key)) {
      out.push(item);
      seen.add(key);
    }
  }
  return out;
}

/** Adds missing keys and list items. Replaces the kit's own hook entries in place instead of duplicating them. */
function mergeJson(theirs, ours) {
  if (Array.isArray(theirs) && Array.isArray(ours)) {
    if (ours.some((v) => kitHookId(v))) return mergeHookArray(theirs, ours);
    const seen = new Set(theirs.map((v) => JSON.stringify(v)));
    return [...theirs, ...ours.filter((v) => !seen.has(JSON.stringify(v)))];
  }
  const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (!isObject(theirs) || !isObject(ours)) return theirs;
  const out = { ...theirs };
  for (const [key, value] of Object.entries(ours)) out[key] = key in theirs ? mergeJson(theirs[key], value) : value;
  return out;
}

function mergeClaudeSettings(theirsText, oursText) {
  const theirs = JSON.parse(theirsText);
  const ours = JSON.parse(oursText);
  const isUpgrade = Boolean(prevManifest) || Boolean(kitHookId(theirs));
  const merged = mergeJson(theirs, ours);
  // Earlier kit versions put Read(./.env.*) in deny, which blocks .env.example and fails kit tests.
  if (isUpgrade && Array.isArray(merged.permissions?.deny)) {
    merged.permissions = { ...merged.permissions, deny: merged.permissions.deny.filter((r) => r !== "Read(./.env.*)") };
  }
  return JSON.stringify(merged) === JSON.stringify(theirs) ? theirsText : `${JSON.stringify(merged, null, 2)}\n`;
}

function mergeAgyHooks(theirsText, oursText) {
  const theirs = JSON.parse(theirsText);
  const ours = JSON.parse(oursText);
  const base = { ...theirs };
  if ("workflow-guard-and-rtk" in base && "workflow-guard" in ours) {
    if (!("workflow-guard" in base)) base["workflow-guard"] = base["workflow-guard-and-rtk"];
    delete base["workflow-guard-and-rtk"];
  }
  const merged = mergeJson(base, ours);
  return JSON.stringify(merged) === JSON.stringify(theirs) ? theirsText : `${JSON.stringify(merged, null, 2)}\n`;
}

function mergeCodexHooks(theirsText, oursText) {
  const theirs = JSON.parse(theirsText);
  const ours = JSON.parse(oursText);
  const merged = mergeJson(theirs, ours);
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

function mergeAgentsMd(theirs, ours) {
  const cleanOurs = stripKitOnly(ours);
  if (prevManifest?.files?.["AGENTS.md"] && prevManifest.files["AGENTS.md"] === hashText(theirs)) {
    return cleanOurs;
  }
  if (theirs.includes(START) || theirs.includes("node scripts/run-quiet.mjs")) return theirs;
  return append(theirs, `${START}\n${cleanOurs.trim()}\n${END}`);
}

const MERGERS = {
  "AGENTS.md": mergeAgentsMd,
  "CLAUDE.md": (theirs) => (/^@AGENTS\.md$/m.test(theirs) ? theirs : append(theirs, "@AGENTS.md")),
  ".gitignore": mergeGitignore,
  ".gitattributes": addLines,
  ".claude/settings.json": mergeClaudeSettings,
  ".agents/hooks.json": mergeAgyHooks,
  ".codex/hooks.json": mergeCodexHooks,
};

const SKIP = /^(README\.md|LICENSE.*|\.claude\/skills|\.agents\/kit-manifest\.json|docs\/raw\/interviews\/\d.*|docs\/wiki\/decisions\/ADR-\d+.*\.md)$/;

for (const rel of listed.stdout.split("\0").filter((f) => f && !SKIP.test(f) && fs.existsSync(path.join(kit, f)))) {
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
      if (merged === read(to)) done.unchanged.push(rel);
      else {
        write(rel, merged);
        if (rel === "AGENTS.md" && normalizeEol(merged) === normalizeEol(installedBuf.toString("utf8"))) {
          nextManifestFiles[rel] = installedHash;
        }
        done.merged.push(rel);
      }
    } catch (error) {
      done.yours.push(`${rel} (couldn't merge: ${error.message})`);
    }
  } else if (prevManifest?.files?.[rel] === targetHash || matchesKitHistory(rel, targetBuf, kitHistory)) {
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
if (done.yours.length) {
  console.log(`Left alone because yours is different (compare with ${kit}):`);
  for (const f of done.yours) console.log(`  ${f}`);
}
console.log(dryRun ? "Nothing was changed." : `Next, in ${target}:\n  git diff\n  node scripts/init-workflow.mjs`);
