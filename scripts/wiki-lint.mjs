#!/usr/bin/env node
/**
 * Cross-platform Deterministic ICM + LLM Wiki (OKF v0.2) Linter (macOS, Linux, Windows).
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { findSecret } from "../.agents/hooks/lib/secrets.mjs";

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
const VALID_STATUSES = new Set(["draft", "active", "superseded", "deprecated"]);
const LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;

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
  for (const line of norm.slice(4, end).split("\n")) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      fm[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "");
    }
  }
  return fm;
}

function parseSources(raw) {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
  return trimmed
    .slice(1, -1)
    .split(",")
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
    .filter(Boolean);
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
    if (fm.status && !VALID_STATUSES.has(fm.status)) {
      errors.push(`${relFromRoot}: invalid status '${fm.status}' (use ${[...VALID_STATUSES].join(", ")}).`);
    }
    let validDateMs = null;
    if (fm.verified) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fm.verified)) {
        errors.push(`${relFromRoot}: invalid verified date '${fm.verified}' (use YYYY-MM-DD).`);
      } else {
        const [y, m, d] = fm.verified.split("-").map(Number);
        const dt = new Date(Date.UTC(y, m - 1, d));
        if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
          errors.push(`${relFromRoot}: invalid verified calendar date '${fm.verified}'.`);
        } else {
          validDateMs = dt.getTime();
        }
      }
    }
    const mDays = /^(\d+)d$/.exec(fm.stale_after || "");
    if (fm.stale_after && !mDays) {
      errors.push(`${relFromRoot}: invalid stale_after '${fm.stale_after}' (use <N>d, e.g. 90d).`);
    }
    if (validDateMs !== null && mDays) {
      const ageDays = Math.floor((todayMs - validDateMs) / 86400000);
      const limit = Number(mDays[1]);
      if (ageDays > limit) {
        warnings.push(`${relFromRoot}: stale (${ageDays}d old > stale_after ${limit}d).`);
      }
    }
    for (const src of parseSources(fm.sources)) {
      if (src.includes("...") || /^(https?:|mailto:)/.test(src)) continue;
      const inDocs = path.resolve(docsDir, src);
      const inRoot = path.resolve(root, src);
      if (!fs.existsSync(inDocs) && !fs.existsSync(inRoot)) {
        errors.push(`${relFromRoot}: broken OKF source -> '${src}'.`);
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

  const lineCount = text.split(/\r?\n/).length;
  if (path.basename(md) !== "log.md" && lineCount > 250) {
    warnings.push(`${relFromRoot}: ${lineCount} lines (consider splitting <= 200-250 lines).`);
  }
}

console.log(`Wiki Lint: scanned ${wikiFiles.length} page(s), ${errors.length} error(s), ${warnings.length} warning(s).`);
for (const w of warnings) console.log(`  [WARN]  ${w}`);
for (const e of errors) console.error(`  [ERROR] ${e}`);
process.exit(errors.length ? 1 : 0);
