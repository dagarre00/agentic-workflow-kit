#!/usr/bin/env node
/**
 * Scans added lines and file names for secrets. Any internal failure exits non-zero, so it never passes by accident.
 * For commit ranges, scans both the range diff and every non-merge commit in the range so a secret added in one
 * commit and removed in the next is still caught.
 * Usage:
 *   node scripts/scan-secrets.mjs --staged          (pre-commit)
 *   node scripts/scan-secrets.mjs <base>...<head>   (CI PR range)
 *   node scripts/scan-secrets.mjs <from> <to>       (CI push range)
 */
import { spawnSync } from "node:child_process";
import { findSecret, isSecretFile } from "../.agents/hooks/lib/secrets.mjs";

const range = process.argv.slice(2);
if (!range.length) {
  console.error("Usage: node scripts/scan-secrets.mjs --staged | <base>...<head> | <from> <to>");
  process.exit(2);
}

function runGit(args, allowFail = false) {
  const res = spawnSync("git", ["-c", "core.quotePath=false", ...args], {
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    windowsHide: true,
  });
  if (res.status !== 0 && !allowFail) {
    console.error(`ERROR [scan-secrets]: git ${args[0]} failed: ${(res.stderr || res.error?.message || "").trim()}`);
    process.exit(2);
  }
  return res;
}

const problems = new Set();

function scanFilesAndPatch(filesOut, patchOut, prefix = "") {
  for (const file of filesOut.split("\0").filter(Boolean)) {
    if (isSecretFile(file)) problems.add(`${prefix}${file}: secret files must not be committed`);
  }

  let file = "";
  let line = 0;
  let remaining = 0; // added lines left in this hunk, so content that starts with "++" isn't mistaken for a header
  for (const row of patchOut.split(/\r?\n/)) {
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (hunk) {
      line = Number(hunk[1]);
      remaining = Number(hunk[2] ?? 1);
    } else if (remaining > 0 && row.startsWith("+")) {
      const label = findSecret(row.slice(1), file);
      if (label) problems.add(`${prefix}${file}:${line}: looks like a ${label}`);
      line++;
      remaining--;
    } else if (remaining === 0 && row.startsWith("+++ ")) {
      file = row.slice(4).replace(/\t$/, "");
    }
  }
}

function scanDiff(diffRange) {
  const files = runGit(["diff", ...diffRange, "--name-only", "--diff-filter=ACMR", "-z"]).stdout;
  const patch = runGit(["diff", ...diffRange, "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-prefix", "--diff-filter=ACMR"]).stdout;
  scanFilesAndPatch(files, patch);
}

function scanCommits(revRange) {
  const list = runGit(["rev-list", "--no-merges", revRange], true);
  if (list.status !== 0) return;
  const commits = list.stdout.split(/\r?\n/).filter(Boolean);
  for (const sha of commits) {
    const files = runGit(["diff-tree", "--root", "-r", "--no-commit-id", "--name-only", "--diff-filter=ACMR", "-z", sha]).stdout;
    const patch = runGit(["diff-tree", "--root", "-r", "--no-commit-id", "-p", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-prefix", "--diff-filter=ACMR", sha]).stdout;
    const short = sha.slice(0, 8);
    const before = problems.size;
    scanFilesAndPatch(files, patch, `${short} `);
    // Avoid duplicate noise if the net range diff already flagged the exact same file/line on HEAD.
    if (commits.length === 1 && problems.size > before) {
      for (const entry of [...problems]) {
        if (entry.startsWith(`${short} `) && problems.has(entry.slice(short.length + 1))) {
          problems.delete(entry);
        }
      }
    }
  }
}

scanDiff(range);

if (!range.includes("--staged") && !range.includes("--cached")) {
  if (range.length === 1 && range[0].includes("...")) {
    const [base, head] = range[0].split("...");
    if (base && head) scanCommits(`${base}..${head}`);
  } else if (range.length === 1 && range[0].includes("..")) {
    scanCommits(range[0]);
  } else if (range.length === 2) {
    const [from, to] = range;
    const fromType = runGit(["cat-file", "-t", from], true).stdout.trim();
    if (fromType === "commit") scanCommits(`${from}..${to}`);
    else if (fromType === "tree") scanCommits(to);
  }
}

if (problems.size) {
  console.error("ERROR [scan-secrets]: blocked.");
  for (const p of problems) console.error(`  ${p}`);
  console.error("Keep secret names in docs/wiki/deployment/inventory.md and the values in your vault.");
  process.exit(1);
}
