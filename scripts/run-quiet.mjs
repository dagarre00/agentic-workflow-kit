#!/usr/bin/env node
/**
 * Runs a command with its output sent to a log. Prints one line on success and a short excerpt on failure.
 * Usage: node scripts/run-quiet.mjs <label> -- <command...>
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const MAX_CHARS = 6000;
const MAX_LINE = 300;
const TAIL_LINES = 30;
const FAILURE_LINES = 15;
const READ_LIMIT = 20 * 1024 * 1024;
const KEEP_LOGS = 50;
const DAY = 24 * 60 * 60 * 1000;
const FAILURE_RE =
  /\b(?:FAIL(?:ED|URE)?|ERROR|AssertionError|panicked|Traceback|error TS\d+)\b|\b\w*Error:(?!\/)|\berror(?:\[[\w-]+\])?:|^\s*(?:✖|✗|✕|×|not ok\b)/;

const args = process.argv.slice(2);
if (args.length < 3 || args[1] !== "--") {
  console.error("Usage: node scripts/run-quiet.mjs <label> -- <command...>");
  process.exit(2);
}
const [label, , cmd, ...cmdArgs] = args;

const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", windowsHide: true });
const repoRoot = top.status === 0 ? top.stdout.trim() : process.cwd();
const logDir = path.join(repoRoot, ".tmp", "logs");
fs.mkdirSync(logDir, { recursive: true });
const oldLogs = fs.readdirSync(logDir).filter((name) => name.endsWith(".log")).map((name) => path.join(logDir, name))
  .map((file) => ({ file, modified: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity }))
  .sort((a, b) => b.modified - a.modified);
for (const { file, modified } of oldLogs.slice(KEEP_LOGS - 1)) {
  if (Date.now() - modified < DAY) continue; // another run may still be writing it
  try { fs.rmSync(file, { force: true }); } catch {}
}
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 17);
const logFile = path.join(logDir, `${label.replace(/[^A-Za-z0-9._-]+/g, "-")}-${stamp}-${process.pid}.log`);
const relLog = path.relative(repoRoot, logFile).replace(/\\/g, "/");

// Windows needs a shell to find npm.cmd and similar, and Node doesn't quote arguments for it. Two programs read the result:
// cmd.exe, which doesn't know \" and would run what follows a later &, so a quote is written as "", and % goes outside the
// quotes, where ^ stops %NAME% from being replaced; and the command itself, which needs backslashes before a quote doubled.
const quoteWin = (a) =>
  /^[\w@+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/(\\*)("|%|$)/g, (_, slashes, c) => slashes + slashes + { '"': '""', "%": '"^%"', "": "" }[c])}"`;
const isWin = process.platform === "win32";

const start = Date.now();
const fd = fs.openSync(logFile, "w");
// Both streams share one file, so output stays in order and has no size limit.
const options = { stdio: ["ignore", fd, fd], windowsHide: true };
const res = isWin
  ? spawnSync([cmd, ...cmdArgs].map(quoteWin).join(" "), { ...options, shell: true })
  : spawnSync(cmd, cmdArgs, options);
if (res.error) fs.writeSync(fd, `\n${res.error.message}\n`);
fs.closeSync(fd);
const elapsed = Math.round((Date.now() - start) / 1000);

// A process killed by a signal has a null status. That is a failure, never a pass.
const status = res.status ?? (res.signal ? 128 + (os.constants.signals[res.signal] ?? 0) : 1);

if (status === 0) {
  console.log(`[PASS] ${label} (${elapsed}s) log: ${relLog}`);
  process.exit(0);
}

function readEnd(file) {
  const size = fs.statSync(file).size;
  const length = Math.min(size, READ_LIMIT);
  const buf = Buffer.alloc(length);
  const handle = fs.openSync(file, "r");
  fs.readSync(handle, buf, 0, length, size - length);
  fs.closeSync(handle);
  return buf.toString("utf8");
}

const clip = (l) => (l.length > MAX_LINE ? `${l.slice(0, MAX_LINE)}… [${l.length} chars]` : l);
const lines = readEnd(logFile).trimEnd().split(/\r?\n/);
const tail = lines.slice(-TAIL_LINES).map(clip);
const earlier = lines.slice(0, -TAIL_LINES).filter((l) => FAILURE_RE.test(l)).slice(0, FAILURE_LINES).map(clip);

const why = res.signal ? `killed by ${res.signal}` : `exit ${status}`;
console.log(`[FAIL] ${label} (${why}, ${elapsed}s) log: ${relLog}`);
if (earlier.length) console.log(`--- Earlier failure lines ---\n${earlier.join("\n")}`.slice(0, MAX_CHARS / 2));
console.log(`--- Last ${tail.length} lines ---\n${tail.join("\n").slice(-MAX_CHARS / 2)}`);
process.exit(status);
