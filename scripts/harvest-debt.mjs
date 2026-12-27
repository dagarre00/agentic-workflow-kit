#!/usr/bin/env node
/**
 * Cross-platform Ponytail `shortcut:` Debt Harvester (macOS, Linux, Windows).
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
const ledger = path.join(root, "docs", "wiki", "debt-ledger.md");
if (!fs.existsSync(ledger)) {
  console.error("ERROR: docs/wiki/debt-ledger.md not found.");
  process.exit(1);
}

const SHORTCUT_RE = /(?:\/\/|#|\/\*|--)\s*shortcut:\s*(.+)/;
const SKIP_DIRS = new Set([
  ".git",
  ".tmp",
  ".worktrees",
  "node_modules",
  ".venv",
  "dist",
  "build",
  ".next",
  "target",
  "docs",
  ".agents",
  ".claude",
]);

const SKIP_FILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "Cargo.lock",
  "poetry.lock",
  "uv.lock",
  "composer.lock",
  "Gemfile.lock",
]);

const rows = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile() && !entry.name.startsWith("harvest-debt.") && !SKIP_FILES.has(entry.name)) {
      let text;
      try {
        const buf = fs.readFileSync(full);
        if (buf.includes(0)) continue; // skip binaries
        text = buf.toString("utf8");
      } catch {
        continue;
      }
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const m = SHORTCUT_RE.exec(lines[i]);
        if (m) {
          const note = m[1].trim().replace(/\*\/$/, "").trim().replace(/\|/g, "\\|");
          rows.push([path.relative(root, full).replace(/\\/g, "/"), i + 1, note]);
        }
      }
    }
  }
}

walk(root);
rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);

const table = [
  "<!-- HARVEST:START -->",
  "| File | Line | Shortcut & Upgrade Trigger |",
  "| :--- | :--- | :--- |",
  ...(rows.length
    ? rows.map(([f, ln, note]) => `| \`${f}\` | L${ln} | ${note} |`)
    : ["| *(None recorded yet)* | — | — |"]),
  "<!-- HARVEST:END -->",
].join("\n");

const MARKER_RE = /<!-- HARVEST:START -->[\s\S]*?<!-- HARVEST:END -->/;
const current = fs.readFileSync(ledger, "utf8");
if (!MARKER_RE.test(current)) {
  console.error("ERROR: docs/wiki/debt-ledger.md is missing HARVEST:START/END markers.");
  process.exit(1);
}

const today = new Date().toISOString().slice(0, 10);
const updated = current
  .replace(MARKER_RE, () => table)
  .replace(/^verified:\s*\S+/m, `verified: ${today}`);

fs.writeFileSync(ledger, updated, "utf8");
console.log(`[ok] Harvested ${rows.length} shortcut: marker(s) into docs/wiki/debt-ledger.md`);
