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

function runGit(args, { allowFail = false, raw = false } = {}) {
  const res = spawnSync("git", ["-c", "core.quotePath=false", ...args], {
    encoding: raw ? undefined : "utf8",
    maxBuffer: 1024 ** 3,
    windowsHide: true,
  });
  if (res.status !== 0 && !allowFail) {
    const errText = raw ? res.stderr?.toString("utf8") : res.stderr;
    console.error(`ERROR [scan-secrets]: git ${args[0]} failed: ${(errText || res.error?.message || "").trim()}`);
    process.exit(2);
  }
  return res;
}

const problems = new Set();

function decodeUtf16Candidates(buf) {
  const out = [];
  const hasLeBom = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe;
  const hasBeBom = buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff;
  const leBase = hasLeBom ? buf.subarray(2) : buf;
  // Git splits UTF-16LE lines on 0x0A, leaving the trailing 0x00 of 0A 00 at byte 0 of the next line.
  const leStarts = leBase[0] === 0x00 ? [1, 0] : [0];
  for (const off of leStarts) {
    const slice = leBase.subarray(off);
    const even = slice.length - (slice.length % 2);
    if (even >= 2) out.push(slice.subarray(0, even).toString("utf16le"));
  }
  const beBase = hasBeBom ? buf.subarray(2) : buf;
  const beEven = beBase.length - (beBase.length % 2);
  if (beEven >= 2) {
    const copy = Buffer.from(beBase.subarray(0, beEven));
    copy.swap16();
    out.push(copy.toString("utf16le"));
  }
  return out;
}

function scanAddedLine(buf, file) {
  const utf8 = buf.toString("utf8").replace(/\r$/, "");
  const direct = findSecret(utf8, file);
  if (direct) return direct;
  if (buf.includes(0)) {
    for (const candidate of decodeUtf16Candidates(buf)) {
      const hit = findSecret(candidate.replace(/\r$/, ""), file);
      if (hit) return hit;
    }
  }
  return null;
}

function scanFilesAndPatch(filesOut, patchBuf, prefix = "") {
  for (const file of filesOut.split("\0").filter(Boolean)) {
    if (isSecretFile(file)) problems.add(`${prefix}${file}: secret files must not be committed`);
  }

  let file = "";
  let line = 0;
  let remaining = 0; // added lines left in this hunk, so content that starts with "++" isn't mistaken for a header
  let pos = 0;
  while (pos < patchBuf.length) {
    const nl = patchBuf.indexOf(0x0a, pos);
    const end = nl === -1 ? patchBuf.length : nl;
    const row = patchBuf.subarray(pos, end);
    pos = nl === -1 ? patchBuf.length : nl + 1;

    if (row.length >= 2 && row[0] === 0x40 && row[1] === 0x40) {
      const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row.toString("utf8").replace(/\r$/, ""));
      if (hunk) {
        line = Number(hunk[1]);
        remaining = Number(hunk[2] ?? 1);
        continue;
      }
    }
    if (remaining > 0 && row[0] === 0x2b) {
      const label = scanAddedLine(row.subarray(1), file);
      if (label) problems.add(`${prefix}${file}:${line}: looks like a ${label}`);
      line++;
      remaining--;
    } else if (remaining === 0 && row.length >= 4 && row[0] === 0x2b && row[1] === 0x2b && row[2] === 0x2b && row[3] === 0x20) {
      file = row.subarray(4).toString("utf8").replace(/\r$/, "").replace(/\t$/, "");
    }
  }
}

// Everything that adds content. T is a changed type, such as a link that became a file.
const ADDED = "--diff-filter=ACMRT";
const PATCH_OPTIONS = ["-U0", "--text", "--no-color", "--no-ext-diff", "--no-textconv", "--no-prefix", ADDED];

function scanDiff(diffRange) {
  const files = runGit(["diff", ...diffRange, "--name-only", ADDED, "-z"]).stdout;
  const patch = runGit(["diff", ...diffRange, ...PATCH_OPTIONS], { raw: true }).stdout;
  scanFilesAndPatch(files, patch);
}

function scanCommits(revRange) {
  const list = runGit(["rev-list", "--no-merges", revRange], { allowFail: true });
  if (list.status !== 0) return;
  const commits = list.stdout.split(/\r?\n/).filter(Boolean);
  for (const sha of commits) {
    const diffTree = ["diff-tree", "--root", "-r", "--no-commit-id"];
    const files = runGit([...diffTree, "--name-only", ADDED, "-z", sha]).stdout;
    const patch = runGit([...diffTree, "-p", ...PATCH_OPTIONS, sha], { raw: true }).stdout;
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
    const fromType = runGit(["cat-file", "-t", from], { allowFail: true }).stdout.trim();
    if (fromType === "commit") scanCommits(`${from}..${to}`);
    else if (fromType === "tree") scanCommits(to);
  }
}

if (problems.size) {
  console.error("ERROR [scan-secrets]: blocked.");
  for (const p of problems) console.error(`  ${p}`);
  console.error("Keep secret names in docs/wiki/deployment/inventory.md and the values in your vault.");
  console.error("For a reviewed false positive, add a comment with `secret-guard: allow` on that line.");
  process.exit(1);
}
