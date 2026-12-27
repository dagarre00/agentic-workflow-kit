#!/usr/bin/env node
/**
 * Cross-platform quiet command wrapper (macOS, Linux, Windows).
 * Usage: node scripts/run-quiet.mjs <label> -- <command...>
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (args.length < 3 || args[1] !== "--") {
  console.error("Usage: node scripts/run-quiet.mjs <label> -- <command...>");
  process.exit(2);
}

const label = args[0];
const cmd = args[2];
const cmdArgs = args.slice(3);

function getRepoRoot() {
  const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    windowsHide: true,
  });
  return res.status === 0 ? res.stdout.trim() : process.cwd();
}

const repoRoot = getRepoRoot();
const logDir = path.join(repoRoot, ".tmp", "logs");
fs.mkdirSync(logDir, { recursive: true });

const safeLabel = label.replace(/[^A-Za-z0-9._-]+/g, "-");
const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
const logFile = path.join(logDir, `${safeLabel}-${ts}.log`);
const relLog = path.relative(repoRoot, logFile).replace(/\\/g, "/");

const start = Date.now();
const res = spawnSync(cmd, cmdArgs, {
  encoding: "utf8",
  shell: process.platform === "win32",
  windowsHide: true,
  maxBuffer: 50 * 1024 * 1024,
});
const elapsed = Math.round((Date.now() - start) / 1000);
const combined = `${res.stdout || ""}${res.stderr || ""}${res.error ? `\n${res.error.message}\n` : ""}`;
fs.writeFileSync(logFile, combined, "utf8");

const lines = combined ? combined.split(/\r?\n/).length : 0;
const status = res.status ?? (res.error ? 1 : 0);

if (status === 0) {
  console.log(`[PASS] ${label} (${elapsed}s, ${lines} lines logged -> ${relLog})`);
  process.exit(0);
}

console.log(`[FAIL] ${label} (exit ${status}, ${elapsed}s, ${lines} lines -> ${relLog})`);
console.log("--- Last 40 lines ---");
console.log(combined.split(/\r?\n/).slice(-40).join("\n"));
process.exit(status);
