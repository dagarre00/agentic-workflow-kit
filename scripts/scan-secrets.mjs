#!/usr/bin/env node
/**
 * Scans added lines and file names for secrets. Any internal failure exits non-zero, so it never passes by accident.
 * Usage:
 *   node scripts/scan-secrets.mjs --staged          (pre-commit)
 *   node scripts/scan-secrets.mjs <base>...<head>   (CI; takes any range that `git diff` does)
 */
import { spawnSync } from "node:child_process";
import { findSecret, isSecretFile } from "../.agents/hooks/lib/secrets.mjs";

const range = process.argv.slice(2);
if (!range.length) {
  console.error("Usage: node scripts/scan-secrets.mjs --staged | <base>...<head>");
  process.exit(2);
}

function gitDiff(...args) {
  const res = spawnSync("git", ["-c", "core.quotePath=false", "diff", ...range, ...args], {
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    windowsHide: true,
  });
  if (res.status !== 0) {
    console.error(`ERROR [scan-secrets]: git diff failed: ${(res.stderr || res.error?.message || "").trim()}`);
    process.exit(2);
  }
  return res.stdout;
}

const problems = [];

for (const file of gitDiff("--name-only", "--diff-filter=ACMR", "-z").split("\0").filter(Boolean)) {
  if (isSecretFile(file)) problems.push(`${file}: secret files must not be committed`);
}

let file = "";
let line = 0;
let remaining = 0; // added lines left in this hunk, so content that starts with "++" isn't mistaken for a header
for (const row of gitDiff("-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-prefix", "--diff-filter=ACMR").split("\n")) {
  const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row);
  if (hunk) {
    line = Number(hunk[1]);
    remaining = Number(hunk[2] ?? 1);
  } else if (remaining > 0 && row.startsWith("+")) {
    const label = findSecret(row.slice(1), file);
    if (label) problems.push(`${file}:${line}: looks like a ${label}`);
    line++;
    remaining--;
  } else if (remaining === 0 && row.startsWith("+++ ")) {
    file = row.slice(4).replace(/\t$/, "");
  }
}

if (problems.length) {
  console.error("ERROR [scan-secrets]: blocked.");
  for (const p of problems) console.error(`  ${p}`);
  console.error("Keep secret names in docs/wiki/deployment/inventory.md and the values in your vault.");
  process.exit(1);
}
