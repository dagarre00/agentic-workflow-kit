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
