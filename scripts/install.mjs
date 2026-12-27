#!/usr/bin/env node
/**
 * Adds the kit to an existing project. It creates and merges, and never replaces a file you already have.
 * Usage: node scripts/install.mjs <project-folder> [--dry-run]
 */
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

const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: kit, encoding: "utf8", windowsHide: true });
if (listed.status !== 0) stop("ERROR: run this from a Git clone of the kit.");

const done = { added: [], merged: [], unchanged: [], yours: [] };
const read = (file) => fs.readFileSync(file, "utf8");

function write(rel, text) {
  if (dryRun) return;
  fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
  fs.writeFileSync(path.join(target, rel), text);
}

const START = "<!-- agentic-workflow-kit:start -->";
const END = "<!-- agentic-workflow-kit:end -->";
const append = (theirs, addition) => `${theirs.trimEnd()}\n\n${addition.trim()}\n`;

/** Adds keys and list items that are missing. Existing values always win. */
function mergeJson(theirs, ours) {
  if (Array.isArray(theirs) && Array.isArray(ours)) {
    const seen = new Set(theirs.map((v) => JSON.stringify(v)));
    return [...theirs, ...ours.filter((v) => !seen.has(JSON.stringify(v)))];
  }
  const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (!isObject(theirs) || !isObject(ours)) return theirs;
  const out = { ...theirs };
  for (const [key, value] of Object.entries(ours)) out[key] = key in theirs ? mergeJson(theirs[key], value) : value;
  return out;
}
const json = (theirs, ours) => {
  const merged = mergeJson(JSON.parse(theirs), JSON.parse(ours));
  return JSON.stringify(merged) === JSON.stringify(JSON.parse(theirs)) ? theirs : `${JSON.stringify(merged, null, 2)}\n`;
};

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

const normalizeEol = (text) => text.replace(/\r\n/g, "\n");
const stripKitOnly = (text) => `${normalizeEol(text).replace(/\n?<!-- kit-only:start -->[\s\S]*?<!-- kit-only:end -->\n?/g, "\n").trimEnd()}\n`;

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

const MERGERS = {
  "AGENTS.md": (theirs, ours) =>
    theirs.includes(START) || theirs.includes("node scripts/run-quiet.mjs")
      ? theirs
      : append(theirs, `${START}\n${stripKitOnly(ours).trim()}\n${END}`),
  "CLAUDE.md": (theirs) => (/^@AGENTS\.md$/m.test(theirs) ? theirs : append(theirs, "@AGENTS.md")),
  ".gitignore": mergeGitignore,
  ".gitattributes": addLines,
  ".claude/settings.json": json,
  ".agents/hooks.json": json,
  ".codex/hooks.json": json,
};

const SKIP = /^(README\.md|LICENSE.*|\.claude\/skills|docs\/raw\/interviews\/\d.*|docs\/wiki\/decisions\/ADR-\d+.*\.md)$/;

for (const rel of listed.stdout.split("\0").filter((f) => f && !SKIP.test(f) && fs.existsSync(path.join(kit, f)))) {
  const from = path.join(kit, rel);
  const to = path.join(target, rel);
  if (!fs.existsSync(to)) {
    if (!dryRun) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      if (rel === "AGENTS.md") fs.writeFileSync(to, stripKitOnly(read(from)));
      else fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    }
    done.added.push(rel);
  } else if (rel === "AGENTS.md" ? stripKitOnly(read(from)) === normalizeEol(read(to)) : fs.readFileSync(from).equals(fs.readFileSync(to))) {
    done.unchanged.push(rel);
  } else if (MERGERS[rel]) {
    try {
      const merged = MERGERS[rel](read(to), read(from));
      if (merged === read(to)) done.unchanged.push(rel);
      else {
        write(rel, merged);
        done.merged.push(rel);
      }
    } catch (error) {
      done.yours.push(`${rel} (couldn't merge: ${error.message})`);
    }
  } else {
    done.yours.push(rel);
  }
}

console.log(`${dryRun ? "Would add" : "Added"} ${done.added.length} file(s). Already there: ${done.unchanged.length}.`);
if (done.merged.length) console.log(`${dryRun ? "Would merge into" : "Merged into"}: ${done.merged.join(", ")}`);
if (done.yours.length) {
  console.log(`Left alone because yours is different (compare with ${kit}):`);
  for (const f of done.yours) console.log(`  ${f}`);
}
console.log(dryRun ? "Nothing was changed." : `Next, in ${target}:\n  git diff\n  node scripts/init-workflow.mjs`);
