#!/usr/bin/env node
/**
 * Cross-platform Deterministic ICM + LLM Wiki (OKF v0.2) Linter (macOS, Linux, Windows).
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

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
const contextFile = path.join(docsDir, "CONTEXT.md");
const inventoryFile = path.join(wikiDir, "deployment", "inventory.md");

const errors = [];
const warnings = [];

if (!fs.existsSync(wikiDir) || !fs.statSync(wikiDir).isDirectory()) {
  console.error("ERROR: docs/wiki/ directory not found.");
  process.exit(1);
}

if (fs.existsSync(contextFile)) {
  const ctxLines = fs.readFileSync(contextFile, "utf8").split(/\r?\n/).length;
  if (ctxLines > 80) {
    warnings.push(`ICM budget: docs/CONTEXT.md has ${ctxLines} lines (target <= 80 lines).`);
  }
}

const indexText = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : "";
if (!fs.existsSync(indexFile)) errors.push("Missing docs/wiki/index.md catalog.");

const REQUIRED_KEYS = ["type", "status", "verified", "stale_after"];
const LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;
const SECRET_RE =
  /ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{24,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|((?:api[_-]?key|secret|token|password|private[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9/+_=-]{16,}['"]?)/i;

const todayMs = Date.UTC(
  new Date().getUTCFullYear(),
  new Date().getUTCMonth(),
  new Date().getUTCDate()
);

function walkMd(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkMd(full));
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(full);
  }
  return out.sort();
}

function parseFrontmatter(text) {
  const norm = text.replace(/\r\n/g, "\n");
  if (!norm.startsWith("---\n")) return null;
  const end = norm.indexOf("\n---\n", 4);
  if (end === -1) return null;
  const fm = {};
  for (const line of norm.slice(4, end).split("\n")) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      fm[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "");
    }
  }
  return fm;
}

const wikiFiles = walkMd(wikiDir);
for (const md of wikiFiles) {
  const relFromWiki = path.relative(wikiDir, md).replace(/\\/g, "/");
  const relFromRoot = path.relative(root, md).replace(/\\/g, "/");
  const text = fs.readFileSync(md, "utf8");

  const fm = parseFrontmatter(text);
  if (!fm) {
    errors.push(`${relFromRoot}: missing YAML frontmatter (OKF v0.2).`);
  } else {
    for (const key of REQUIRED_KEYS) {
      if (!fm[key]) errors.push(`${relFromRoot}: missing required OKF key '${key}'.`);
    }
    const mDays = /^(\d+)d$/.exec(fm.stale_after || "");
    if (fm.verified && mDays) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fm.verified)) {
        errors.push(`${relFromRoot}: invalid verified date '${fm.verified}' (use YYYY-MM-DD).`);
      } else {
        const [y, m, d] = fm.verified.split("-").map(Number);
        const ageDays = Math.floor((todayMs - Date.UTC(y, m - 1, d)) / 86400000);
        const limit = Number(mDays[1]);
        if (ageDays > limit) {
          warnings.push(`${relFromRoot}: stale (${ageDays}d old > stale_after ${limit}d).`);
        }
      }
    }
  }

  if (path.resolve(md) !== path.resolve(indexFile)) {
    if (!indexText.includes(`(${relFromWiki})`) && !indexText.includes(`(./${relFromWiki})`)) {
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
    for (const m of line.matchAll(LINK_RE)) {
      const target = m[1].trim().split("#")[0];
      if (!target || /^(https?:|mailto:|file:)/.test(target)) continue;
      const resolved = path.resolve(path.dirname(md), target);
      if (!fs.existsSync(resolved)) {
        errors.push(`${relFromRoot}: broken link -> '${target}'.`);
      }
    }
  }

  const lineCount = text.split(/\r?\n/).length;
  if (path.basename(md) !== "log.md" && lineCount > 250) {
    warnings.push(`${relFromRoot}: ${lineCount} lines (consider splitting <= 200-250 lines).`);
  }
}

if (fs.existsSync(inventoryFile)) {
  const invText = fs.readFileSync(inventoryFile, "utf8");
  if (SECRET_RE.test(invText)) {
    errors.push(
      "docs/wiki/deployment/inventory.md: potential raw secret value detected! Store secret NAMES/vaults ONLY."
    );
  }
}

console.log(`Wiki Lint: scanned ${wikiFiles.length} page(s), ${errors.length} error(s), ${warnings.length} warning(s).`);
for (const w of warnings) console.log(`  [WARN]  ${w}`);
for (const e of errors) console.error(`  [ERROR] ${e}`);
process.exit(errors.length ? 1 : 0);
