#!/usr/bin/env node
/**
 * Pre-tool guard shared by every harness. It catches accidents: commits or pushes to main, merges that no check protects,
 * secrets in files, and whole-file reads of generated noise.
 *
 * It is not a security boundary. It reads command text, so a determined or unusual command gets past it.
 * The enforced layers are branch protection on GitHub, .githooks/ and CI.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { checkCommand } from "./lib/commands.mjs";
import { isSecretGlob } from "./lib/globs.mjs";
import { readCall, writeDecision } from "./lib/harness.mjs";
import { findSecret, isSecretFile } from "./lib/secrets.mjs";

const ALWAYS_NOISY = /\/(node_modules|\.venv|venv|\.next|__pycache__)\//;
const NOISY_IF_IGNORED = /\/(dist|build|target|\.tmp\/logs)\//;
const NOISY_FILES = new Set([
  "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb",
  "Cargo.lock", "poetry.lock", "uv.lock", "composer.lock", "Gemfile.lock",
]);

function isGitIgnored(file, cwd) {
  const res = spawnSync("git", ["check-ignore", "-q", "--", file], { cwd, timeout: 2000, windowsHide: true });
  return res.status === 0;
}

function isBlockedSecretFile(file, cwd) {
  const name = path.posix.basename("/" + String(file || "").replace(/\\/g, "/")).toLowerCase();
  return isSecretFile(file) || (name === ".npmrc" && isGitIgnored(file, cwd));
}

function checkRead({ paths, bounded, cwd }) {
  for (const file of paths) {
    if (isBlockedSecretFile(file, cwd)) {
      return `Secret guard: '${file}' holds secret values. Use the names in .env.example, or in docs/wiki/deployment/inventory.md if the project has one.`;
    }
    if (bounded) continue;
    const full = "/" + file.replace(/\\/g, "/");
    const name = path.posix.basename(full);
    const noisy =
      NOISY_FILES.has(name) || /\.min\.(js|css)$/.test(name) || ALWAYS_NOISY.test(full) ||
      (NOISY_IF_IGNORED.test(full) && isGitIgnored(file, cwd));
    if (noisy) return `Context guard: '${name}' is generated. Search it, or read a line range instead of the whole file.`;
  }
  return null;
}

function checkSearch({ paths, globs, cwd }) {
  const secret = paths.find((file) => isBlockedSecretFile(file, cwd)) ?? globs.find(isSecretGlob);
  return secret ? `Secret guard: refusing to search '${secret}', which holds secret values. Use the names in .env.example.` : null;
}

function checkWrite({ paths, content, cwd }) {
  const secretFile = paths.find((file) => isBlockedSecretFile(file, cwd));
  if (secretFile) return `Secret guard: refusing to write '${secretFile}'. Ask the user to create it.`;
  for (const file of paths.length ? paths : [""]) {
    const label = findSecret(content, file);
    if (label) return `Secret guard: the content looks like it has a ${label}. Record the name, never the value.`;
  }
  return null;
}

try {
  const payload = JSON.parse(fs.readFileSync(0, "utf8"));
  const call = readCall(payload);
  const check = { shell: checkCommand, read: checkRead, search: checkSearch, write: checkWrite }[call.kind];
  writeDecision(call.harness, check?.(call) ?? null);
} catch (error) {
  // An accident guard must not block all work when it breaks itself, but it must say so.
  console.error(`Workflow guard skipped this call: ${error.message}`);
}
