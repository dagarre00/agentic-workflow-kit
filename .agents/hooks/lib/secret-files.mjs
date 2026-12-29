/** Decides whether a path or a search filter, as a tool or a command names it, means a secret file. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { isSecretFile } from "./secrets.mjs";

/** `*.{pem,key}` as [`*.pem`, `*.key`]. */
function expandBraces(glob) {
  let done = [glob];
  // shortcut: stops at 1000 patterns, raise it if a real filter needs more.
  while (done.length < 1000 && done.some((g) => /\{[^{}]*\}/.test(g))) {
    done = done.flatMap((g) => {
      const m = /\{([^{}]*)\}/.exec(g);
      return m ? m[1].split(",").map((part) => g.slice(0, m.index) + part + g.slice(m.index + m[0].length)) : [g];
    });
  }
  return done;
}

/** True for a search filter that selects secret files, such as `.env*` or `*.pem`. One that starts with ! leaves them out. */
export function isSecretGlob(glob) {
  return !glob.startsWith("!") && expandBraces(glob).some((part) => isSecretFile(part.replace(/[*?]+$/, "").replace(/[*?]+/g, "x")));
}

export function isGitIgnored(file, cwd) {
  return spawnSync("git", ["check-ignore", "-q", "--", file], { cwd, timeout: 2000, windowsHide: true }).status === 0;
}

/** True for a secret file, a wildcard that matches one, and an .npmrc that Git ignores, because that one usually holds a token. */
export function isBlockedSecretFile(file, cwd) {
  const text = String(file || "");
  if (/[*?{]/.test(text) ? isSecretGlob(text) : isSecretFile(text)) return true;
  return path.posix.basename(text.replace(/\\/g, "/")).toLowerCase() === ".npmrc" && isGitIgnored(text, cwd);
}
