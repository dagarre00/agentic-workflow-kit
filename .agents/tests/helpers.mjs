// Shared by the kit's own tests. Node runs each *.test.mjs file in its own process, several at once, so tests must not change the kit's folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { after } from "node:test";

export const kit = path.resolve(import.meta.dirname, "../..");
export const isWin = process.platform === "win32";
export const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "kit-test-")));
after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 }));

export const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@localhost", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@localhost",
  GIT_CONFIG_GLOBAL: path.join(temp, "no-config"), GIT_CONFIG_NOSYSTEM: "1", ALLOW_MAIN_PUSH: "",
  GH_CONFIG_DIR: path.join(temp, "no-gh"), GH_TOKEN: "", GITHUB_TOKEN: "", // logged out, so no test reaches GitHub
};
export const run = (bin, args, cwd = kit, opts = {}) => spawnSync(bin, args, { cwd, encoding: "utf8", env: ENV, windowsHide: true, maxBuffer: 1e8, ...opts });
export const node = (script, args, cwd, opts) => run(process.execPath, [path.join(kit, script), ...args], cwd, opts);
export function git(cwd, ...args) {
  const res = run("git", args, cwd);
  assert.equal(res.status, 0, `git ${args.join(" ")}: ${res.stderr}`);
  return res.stdout.trim();
}
export const write = (dir, file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
let count = 0;
export function repo(branch = "main") {
  const dir = path.join(temp, `repo-${count++}`);
  fs.mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  write(dir, "README.md", "hello\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "first");
  if (branch !== "main") git(dir, "checkout", "-qb", branch);
  return dir;
}

// Made at run time so the secret check doesn't flag this file.
export const TOKEN = `gh${"p"}_${"a1B2".repeat(9)}`;

/**
 * A `gh` for the merge guard that knows a few repositories: own/protected, own/ruleset, own/bypass (admins skip the checks) and x/y (no checks).
 * Pull request 9 goes into an unprotected branch, and 404 doesn't exist. Works on Windows, where a copy of node named gh.exe runs it.
 */
export function mergeGh() {
  const bin = path.join(temp, "merge-gh");
  const script = path.join(bin, "gh.cjs");
  write(bin, "gh.cjs", `
if (/^gh(\\.exe)?$/i.test(require("path").basename(process.execPath)) || require.main === module) {
  const args = process.argv.slice(require.main === module ? 2 : 1);
  args[0] = require("path").basename(args[0]);
  if (process.env.SLOW) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.SLOW));
  const answer = (value) => { require("fs").writeSync(1, JSON.stringify(value)); process.exit(0); };
  if (args[0] === "pr" && args[1] === "view") {
    const link = args.map((a) => /^https:\\/\\/github\\.com\\/(.+)\\/pull\\/(\\d+)$/.exec(a)).find(Boolean);
    const repo = link?.[1] ?? (args.includes("-R") ? args[args.indexOf("-R") + 1] : "own/protected");
    const number = link?.[2] ?? args.find((a) => /^\\d+$/.test(a)) ?? "1";
    if (number === "404") process.exit(1);
    answer({ url: "https://github.com/" + repo + "/pull/" + number, baseRefName: number === "9" ? "loose" : "main" });
  }
  const [, repo, endpoint, branch] = /^repos\\/([^/]+\\/[^/]+)\\/(branches|rules\\/branches)\\/(.+)$/.exec(args.at(-1)) ?? process.exit(1);
  if (endpoint === "rules/branches") answer(repo === "own/ruleset" && branch === "main" ? [{ type: "required_status_checks" }] : []);
  const level = branch === "main" && { "own/protected": "everyone", "own/bypass": "non_admins" }[repo];
  answer({ protection: { required_status_checks: { enforcement_level: level || "off", contexts: level ? ["ci"] : [] } } });
}
`);
  if (isWin) fs.copyFileSync(process.execPath, path.join(bin, "gh.exe"));
  else { write(bin, "gh", `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`); fs.chmodSync(path.join(bin, "gh"), 0o755); }
  const pathKey = Object.keys(ENV).find((key) => key.toUpperCase() === "PATH");
  return { ...ENV, [pathKey]: `${bin}${path.delimiter}${ENV[pathKey]}`, ...(isWin && { NODE_OPTIONS: `--require "${script.replace(/\\/g, "/")}"` }) };
}

/** A `gh` that answers from environment variables. Windows can't start a script as `gh`, so those tests run elsewhere. */
export function fakeGh() {
  const bin = path.join(temp, "bin");
  write(bin, "gh", `#!${process.execPath}
const fs = require("fs"), args = process.argv.slice(2), e = process.env;
if (args[0] === "pr") { if (!e.PR) process.exit(1); console.log(e.PR); }
else if (args[1] === "repos/{owner}/{repo}") {
  if (e.FAIL_API) { console.error("HTTP 403"); process.exit(1); }
  console.log(JSON.stringify({ full_name: "o/r", default_branch: e.DEFAULT_BRANCH || "main" }));
} else if (args.includes("PUT")) {
  if (e.URL_OUT) fs.writeFileSync(e.URL_OUT, args.find((a) => a.startsWith("repos/")) || "");
  fs.writeFileSync(e.SENT, fs.readFileSync(0));
} else {
  const hasSent = e.SENT && fs.existsSync(e.SENT);
  if (!hasSent && e.EXISTING === "404") { console.error("HTTP 404: Branch not protected"); process.exit(1); }
  console.log(!hasSent && e.EXISTING ? e.EXISTING : (e.LIVE || "{}"));
}
`);
  fs.chmodSync(path.join(bin, "gh"), 0o755);
  return { ...ENV, PATH: `${bin}${path.delimiter}${ENV.PATH}` };
}
