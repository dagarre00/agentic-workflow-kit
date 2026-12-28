#!/usr/bin/env node
/**
 * Progressive-disclosure wiki linter (macOS, Linux, Windows).
 * Checks only real breakages: missing index.md, orphan pages, broken local links, secrets, and >250-line pages.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { findSecret } from "../.agents/hooks/lib/secrets.mjs";

function getRepoRoot() {
  const res = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", windowsHide: true });
  return res.status === 0 ? res.stdout.trim() : process.cwd();
}

const root = getRepoRoot();
const wikiDir = path.join(root, "docs", "wiki");
const indexFile = path.join(wikiDir, "index.md");
const errors = [];
const warnings = [];

if (!fs.existsSync(wikiDir) || !fs.statSync(wikiDir).isDirectory()) {
  console.error("ERROR: docs/wiki/ directory not found.");
  process.exit(1);
}

const indexText = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : "";
if (!fs.existsSync(indexFile)) errors.push("Missing docs/wiki/index.md catalog.");

const LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;

function walkMd(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkMd(full));
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(full);
  }
  return out.sort();
}

const wikiFiles = walkMd(wikiDir);
for (const md of wikiFiles) {
  const relFromWiki = path.relative(wikiDir, md).replace(/\\/g, "/");
  const relFromRoot = path.relative(root, md).replace(/\\/g, "/");
  const text = fs.readFileSync(md, "utf8");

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

  const lineCount = text.split(/\r?\n/).length;
  if (lineCount > 250) {
    warnings.push(`${relFromRoot}: ${lineCount} lines (consider splitting <= 200-250 lines).`);
  }
}

console.log(`Wiki Lint: scanned ${wikiFiles.length} page(s), ${errors.length} error(s), ${warnings.length} warning(s).`);
for (const w of warnings) console.log(`  [WARN]  ${w}`);
for (const e of errors) console.error(`  [ERROR] ${e}`);
process.exit(errors.length ? 1 : 0);
