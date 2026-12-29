/** Its own file because an upgrade keeps a project's edited commands.mjs, which wouldn't have a new export. */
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
