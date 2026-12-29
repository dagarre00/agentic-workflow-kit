#!/usr/bin/env node
/**
 * Checks docs/wiki: links, sources, index, frontmatter and secrets. Also lists files in docs/raw that no page cites yet.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { findSecret } from "../.agents/hooks/lib/secrets.mjs";
import { TODO_FILE, parseTodos } from "./lib/todo.mjs";

function getRepoRoot() {
  const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    windowsHide: true,
  });
  return res.status === 0 ? res.stdout.trim() : process.cwd();
}

const root = getRepoRoot();
const docsDir = path.join(root, "docs");
const wikiDir = path.join(docsDir, "wiki");
const indexFile = path.join(wikiDir, "index.md");
const rawDir = path.join(docsDir, "raw");

const errors = [];
const warnings = [];

if (!fs.existsSync(wikiDir) || !fs.statSync(wikiDir).isDirectory()) {
  console.error("ERROR: docs/wiki/ directory not found.");
  process.exit(1);
}

const indexText = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : "";
if (!fs.existsSync(indexFile)) errors.push("Missing docs/wiki/index.md catalog.");

const REQUIRED_KEYS = ["type", "status"];
const VALID_STATUSES = new Set(["draft", "active", "superseded", "deprecated"]);
const LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

const unquote = (s) => s.replace(/^(['"])(.*)\1$/, "$2");

function parseFrontmatter(text) {
  const norm = text.replace(/\r\n/g, "\n");
  if (!norm.startsWith("---\n")) return null;
  let end = -1;
  let pos = 4;
  while (pos <= norm.length) {
    const idx = norm.indexOf("\n---", pos);
    if (idx === -1) break;
    const after = norm[idx + 4];
    if (after === undefined || after === "\n") {
      end = idx;
      break;
    }
    pos = idx + 4;
  }
  if (end === -1) return null;
  const fm = {};
  let key = "";
  for (const line of norm.slice(4, end).split("\n")) {
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (item && key !== "sources") continue;
    if (item) {
      fm.sourceList = [...(fm.sourceList ?? []), unquote(item[1].trim())];
      continue;
    }
    const idx = line.indexOf(":");
    if (idx > 0) {
      key = line.slice(0, idx).trim();
      fm[key] = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "");
    }
  }
  return fm;
}

function parseSources(raw) {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
  return [...trimmed.slice(1, -1).matchAll(/"([^"]*)"|'([^']*)'|([^\s,][^,]*)/g)]
    .map((m) => (m[1] ?? m[2] ?? m[3]).trim())
    .filter(Boolean);
}

const cited = [];
const wikiFiles = walkFiles(wikiDir).filter((f) => f.endsWith(".md"));
for (const md of wikiFiles) {
  const relFromWiki = path.relative(wikiDir, md).replace(/\\/g, "/");
  const relFromRoot = path.relative(root, md).replace(/\\/g, "/");
  const text = fs.readFileSync(md, "utf8");

  const fm = parseFrontmatter(text);
  if (!fm) {
    errors.push(`${relFromRoot}: missing YAML frontmatter.`);
  } else {
    for (const key of REQUIRED_KEYS) {
      if (!fm[key]) errors.push(`${relFromRoot}: missing required key '${key}'.`);
    }
    if (fm.status && !VALID_STATUSES.has(fm.status)) {
      errors.push(`${relFromRoot}: invalid status '${fm.status}' (use ${[...VALID_STATUSES].join(", ")}).`);
    }
    for (const src of [...parseSources(fm.sources), ...(fm.sourceList ?? [])]) {
      if (!src.trim()) continue; // a blank source would count as all of docs/
      if (src.includes("...") || /^(https?:|mailto:)/.test(src)) continue;
      const found = [path.resolve(docsDir, src), path.resolve(root, src)].find((p) => fs.existsSync(p));
      if (found) {
        cited.push(found);
      } else {
        errors.push(`${relFromRoot}: broken source -> '${src}'.`);
      }
    }
  }

  if (path.resolve(md) !== path.resolve(indexFile)) {
    const escaped = relFromWiki.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const indexedRe = new RegExp(`\\((?:\\./)?${escaped}(?:#[^)\\s]*)?(?:\\s+["'][^"']*["'])?\\)`);
    if (!indexedRe.test(indexText)) {
      errors.push(`${relFromRoot}: orphan page not linked from docs/wiki/index.md.`);
    }
  }

  let inCode = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const cleanLine = line.replace(/`+[^`]*`+/g, "");
    for (const m of cleanLine.matchAll(LINK_RE)) {
      const rawTarget = m[1].trim().replace(/\s+["'][^"']*["']\s*$/, "").replace(/^<|>$/g, "");
      const target = rawTarget.split("#")[0].split("?")[0];
      if (!target || /^(https?:|mailto:|file:)/.test(target)) continue;
      let decoded = target;
      try { decoded = decodeURIComponent(target); } catch {}
      const resolved = path.resolve(path.dirname(md), decoded);
      if (!fs.existsSync(resolved)) {
        errors.push(`${relFromRoot}: broken link -> '${target}'.`);
      }
    }
  }

  const secretLabel = findSecret(text, md);
  if (secretLabel) {
    errors.push(`${relFromRoot}: looks like it contains a ${secretLabel}. Store names only.`);
  }

  if (relFromRoot === TODO_FILE) {
    const seen = new Set();
    for (const { id, text: item } of parseTodos(text)) {
      if (!id) warnings.push(`${relFromRoot}: no one can take '${item.slice(0, 60)}'. Start it with an ID such as \`feat/short-name\`.`);
      else if (seen.has(id)) errors.push(`${relFromRoot}: two todos have the ID '${id}'.`);
      seen.add(id);
    }
  }

  const lineCount = text.split(/\r?\n/).length;
  if (lineCount > 250) {
    warnings.push(`${relFromRoot}: ${lineCount} lines (consider splitting <= 200-250 lines).`);
  }
}

// The generated HTML forms are questions, not sources. The answers people send back are.
const isForm = (rel) => /^(interviews|ui-reviews)\/[^/]+\.html$/.test(rel);
const isCited = (file) => cited.some((c) => file === c || file.startsWith(c + path.sep));
const pending = (fs.existsSync(rawDir) ? walkFiles(rawDir) : [])
  .filter((file) => !isCited(file))
  .map((file) => path.relative(rawDir, file).replace(/\\/g, "/"))
  .filter((rel) => rel !== "README.md" && !path.basename(rel).startsWith(".") && !isForm(rel));
if (pending.length) {
  const more = pending.length > 10 ? `, and ${pending.length - 10} more` : "";
  warnings.push(`docs/raw: ${pending.length} file(s) no wiki page cites yet: ${pending.slice(0, 10).join(", ")}${more}.`);
}

console.log(`Wiki Lint: scanned ${wikiFiles.length} page(s), ${errors.length} error(s), ${warnings.length} warning(s).`);
for (const w of warnings) console.log(`  [WARN]  ${w}`);
for (const e of errors) console.error(`  [ERROR] ${e}`);
process.exit(errors.length ? 1 : 0);
