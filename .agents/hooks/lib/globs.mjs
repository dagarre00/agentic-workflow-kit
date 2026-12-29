/** Its own file because an upgrade keeps a project's edited commands.mjs, which wouldn't have a new export. */
import { isSecretFile } from "./secrets.mjs";

/** True for a search filter that selects secret files, such as `.env*` or `*.pem`. One that starts with ! leaves them out. */
export function isSecretGlob(glob) {
  return !glob.startsWith("!") && glob.split(/[,{}]+/).some((part) => isSecretFile(part.replace(/[*?]+$/, "").replace(/[*?]+/g, "x")));
}
