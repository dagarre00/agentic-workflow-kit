/** Shell-command rules for the guard. Works on bash, PowerShell and cmd syntax. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { isBlockedSecretFile, isSecretGlob } from "./secret-files.mjs";
import { findSecret, isEnvTemplate } from "./secrets.mjs";

const SECRET_NAMES_HINT = "Use the names in .env.example, or in docs/wiki/deployment/inventory.md if the project has one.";

const PREFIX_WORDS = new Set(["sudo", "command", "exec", "nohup", "time", "if", "then", "else", "elif", "while", "do", "!", "{"]);
const FILE_READERS = new Set([
  "cat", "type", "get-content", "gc", "less", "more", "head", "tail", "bat",
  "nl", "tac", "sort", "cut", "strings", "base64", "xxd", "od",
]);
const COPY_CMDS = new Set(["cp", "copy", "copy-item"]);
const SEARCHERS = new Set(["grep", "rg", "findstr", "select-string"]);
const AWK_CMDS = new Set(["awk", "gawk", "mawk", "nawk"]);
const PS_WRITERS = new Set(["set-content", "sc", "add-content", "ac", "out-file", "tee-object"]);
const SHELLS = new Set(["bash", "sh", "zsh", "pwsh", "powershell", "cmd"]);
const NEW_WORKTREE = "Work on a branch: `node scripts/worktree.mjs new <type>/<slug>`.";

const SEARCHER_VAL_OPTS = new Set([
  "-g", "--glob", "--iglob", "-t", "--type", "-T", "--type-not", "-A", "-B", "-C", "-m", "--max-count", "--max-depth",
  "-j", "--threads", "--color", "--encoding", "--type-add", "--ignore-file", "--include", "--exclude", "--exclude-dir",
  "-e", "--regexp", "-f", "--file",
]);
const SED_VAL_OPTS = new Set(["-e", "--expression", "-f", "--file"]);
const AWK_VAL_OPTS = new Set(["-F", "--field-separator", "-v", "--assign", "-f", "--file"]);
const TIMEOUT_VAL_OPTS = new Set(["-k", "--kill-after", "-s", "--signal"]);
const XARGS_VAL_OPTS = new Set([
  "-I", "-L", "-n", "-P", "-s", "-d", "-E", "-a", "--arg-file", "--delimiter", "--eof", "--replace",
  "--max-lines", "--max-args", "--max-procs", "--max-chars", "--process-slot-var",
]);
const ENV_VAL_OPTS = new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"]);

/** The `$(...)` or backtick command that starts at `i` in double-quoted text, as { inner, end }, or null. */
function substitutionAt(text, i) {
  if (text[i] === "`") {
    // A lone backtick is PowerShell's escape character, so the closing one has to be in the same string.
    for (let j = i + 1; j < text.length && text[j] !== '"'; j++) {
      if (text[j] === "\\") j++;
      else if (text[j] === "`") return { inner: text.slice(i + 1, j), end: j };
    }
    return null;
  }
  if (text[i] !== "$" || text[i + 1] !== "(") return null;
  let depth = 1;
  let quote = "";
  for (let j = i + 2; j < text.length; j++) {
    const c = text[j];
    if (c === "\\" && quote !== "'") j++;
    else if (quote) { if (c === quote) quote = ""; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return { inner: text.slice(i + 2, j), end: j };
  }
  return null;
}

/** bash: `<<EOF`, its body and the closing `EOF`. */
const HERE_DOC_RE =
  /(?<!<)<<(?!<)-?[ \t]*(?:(['"])([\w-]+)\1|(\\?)([\w-]+))([^\n]*)\n((?:[\s\S]*?\n)??)[ \t]*\2\4(?=\r?\n|$)/g;
/** PowerShell: `@'` or `@"` at the end of a line, the body, and the closing `'@` or `"@` at the start of one. */
const HERE_STRING_RE = /@(['"])[ \t]*\r?\n((?:[\s\S]*?\n)??)\1@/g;

/** The commands that a shell runs inside a text body: `$(...)`, and backticks except in PowerShell, where they escape. */
function substitutionsIn(body, escape) {
  const found = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === escape) i++;
    else if (body[i] !== "`" || escape !== "`") {
      const sub = substitutionAt(body, i);
      if (sub?.inner) found.push({ inner: sub.inner });
      if (sub) i = sub.end;
    }
  }
  return found;
}

/**
 * Splits a command line into commands ({ words, redirects }). Quoted text stays in one word; redirects are separated.
 * A command inside double quotes, such as "$(cat x)", comes out as { inner } with its own source.
 */
export function parse(source) {
  const commands = [];
  // The body of a here-document or here-string is data, not commands. Unless it is quoted, the shell still runs substitutions in it.
  const text = source
    .replace(HERE_DOC_RE, (_, quote, _1, escape, _2, rest, body) => {
      if (!quote && !escape) commands.push(...substitutionsIn(body, "\\"));
      return rest;
    })
    .replace(HERE_STRING_RE, (_, quote, body) => {
      if (quote === '"') commands.push(...substitutionsIn(body, "`"));
      return "here-string";
    });
  let words = [];
  let redirects = [];
  let word = null;
  let quote = "";
  let i = 0;

  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endCommand = () => {
    endWord();
    if (words.length || redirects.length) commands.push({ words, redirects });
    words = [];
    redirects = [];
  };

  function readToken() {
    while (i < text.length && (text[i] === " " || text[i] === "\t")) i++;
    let tok = "";
    let q = "";
    while (i < text.length) {
      const c = text[i];
      const next = text[i + 1];
      if (q) {
        if (c === q) { q = ""; i++; }
        else if (c === "\\" && q === '"' && next === '"' && /(?:^|[:=])[A-Za-z]:$/.test(tok) && (!text[i + 2] || /[\s;|&()<>]/.test(text[i + 2]))) {
          tok += c; i++;
        } else if (c === "\\" && q === '"' && (next === '"' || next === "\\")) { tok += next; i += 2; }
        else { tok += c; i++; }
      } else if (c === '"' || c === "'") {
        q = c; i++;
      } else if (c === "\\" && next && /[\s"'`;|&()<>]/.test(next)) {
        tok += next; i += 2;
      } else if (/[\s;|&()<>\n`]/.test(c)) {
        break;
      } else {
        tok += c; i++;
      }
    }
    return tok;
  }

  for (; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    const found = quote === '"' && substitutionAt(text, i);
    if (found) {
      commands.push({ inner: found.inner });
      word += text.slice(i, found.end + 1);
      i = found.end;
    } else if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && next === '"' && /(?:^|[:=])[A-Za-z]:$/.test(word) && (!text[i + 2] || /[\s;|&()<>]/.test(text[i + 2]))) {
        word += c;
      } else if (c === "\\" && quote === '"' && (next === '"' || next === "\\")) word += text[++i];
      else if (c === "\\" && quote === '"' && (next === "$" || next === "`")) word += c + text[++i];
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= "";
    } else if ((c === "\\" || c === "`") && (next === "\n" || next === "\r")) {
      i += next === "\r" && text[i + 2] === "\n" ? 2 : 1; // line continuation (LF or CRLF)
    } else if (c === "`") {
      endCommand();
    } else if (c === "\\" && next && /[\s"'`;|&()<>]/.test(next)) {
      word = (word ?? "") + text[++i];
    } else if (c === "#" && word === null) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (c === "&" && next === ">") {
      endWord();
      const op = text[i + 2] === ">" ? "&>>" : "&>";
      i += op.length;
      const target = readToken();
      if (target) redirects.push({ op, target });
      i--;
    } else if (c === "<" || c === ">") {
      if (word !== null && /^(?:\d+|\*)$/.test(word)) word = null;
      else endWord();
      if (next === "&") {
        const op = `${c}&`;
        i += 2;
        const target = readToken();
        if (target && !/^(?:\d+|-)$/.test(target)) redirects.push({ op, target });
        i--;
      } else if (c === "<" && next === "<" && text[i + 2] === "<") {
        i += 3;
        readToken();
        i--;
      } else if (c === "<" && next === "<") {
        i += text[i + 2] === "-" ? 3 : 2;
        readToken();
        i--;
      } else {
        const op = (c === ">" && (next === ">" || next === "|")) || (c === "<" && next === ">") ? c + next : c;
        i += op.length;
        const target = readToken();
        if (target) redirects.push({ op, target });
        i--;
      }
    } else if (/[;|&()\n]/.test(c)) {
      endCommand();
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      word = (word ?? "") + c;
    }
  }
  endCommand();
  return commands;
}

/** Git Bash on Windows writes C:\\x as /c/x, which Node would look for in C:\\c\\x. */
function resolveDir(from, to) {
  return path.resolve(from, process.platform === "win32" ? to.replace(/^\/([A-Za-z])(?=\/|$)/, "$1:/") : to);
}

function git(args, cwd) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 2000, windowsHide: true });
  return res.status === 0 ? res.stdout.trim() : null;
}

function protectedBranches(dir, state) {
  if (state.protected.has(dir)) return state.protected.get(dir);
  const set = new Set(["main", "master"]);
  const remoteHead = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], dir);
  if (remoteHead) set.add(remoteHead.replace(/^origin\//, ""));
  state.protected.set(dir, set);
  return set;
}

const programName = (word) => word.replace(/\\/g, "/").split("/").pop().replace(/\.exe$/i, "").toLowerCase();

/** True for `--long` or for a short flag (alone or grouped), respecting options that take values. */
function hasFlag(args, short, long = [], reqValShorts = "", reqValLongs = new Set(), optValShorts = "") {
  const longs = Array.isArray(long) ? long : long ? [long] : [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") break;
    if (a.startsWith("--")) {
      const name = a.split("=")[0];
      if (longs.includes(name)) return true;
      if (!a.includes("=") && reqValLongs.has(name)) i++;
    } else if (a.startsWith("-") && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        if (short && ch === short) return true;
        if (reqValShorts.includes(ch)) {
          if (j === a.length - 1) i++;
          break;
        }
        if (optValShorts.includes(ch)) break;
      }
    }
  }
  return false;
}

/** Collects positional args, skipping options and values of options in `valOpts` / `reqValShorts`. */
function getPositionals(args, valOpts = new Set(), reqValShorts = "", caseInsensitive = false) {
  const out = [];
  let afterDash = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (afterDash) { out.push(a); continue; }
    if (a === "--") { afterDash = true; continue; }
    if (a.startsWith("--")) {
      const name = a.split("=")[0];
      if (!a.includes("=") && valOpts.has(name)) i++;
    } else if (a.startsWith("-") && a.length > 1) {
      if (valOpts.has(a) || (caseInsensitive && valOpts.has(a.toLowerCase()))) { i++; continue; }
      for (let j = 1; j < a.length; j++) {
        if (reqValShorts.includes(a[j])) {
          if (j === a.length - 1) i++;
          break;
        }
      }
    } else {
      out.push(a);
    }
  }
  return out;
}

function checkPush(args, currentBranch, protectedSet) {
  const optionsWithValue = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
  const hasExplicitRepo = args.some((a) => a === "--repo" || a.startsWith("--repo="));
  const pos = getPositionals(args, optionsWithValue, "o");
  const refspecs = hasExplicitRepo ? pos : pos.slice(1);
  const defaultDest = hasFlag(args, null, ["--tags"], "o", optionsWithValue) ? [] : [currentBranch];
  const destinations = (refspecs.length ? refspecs : defaultDest)
    .map((r) => r.replace(/^\+/, "").split(":").pop().replace(/^refs\/heads\//, ""))
    .map((r) => (r === "HEAD" || r === "@" ? currentBranch : r));

  if (destinations.some((d) => protectedSet.has(d)) || hasFlag(args, null, ["--all", "--mirror", "--branches"], "o", optionsWithValue)) {
    return "Git guard: main only changes through a pull request. Push your branch and open one.";
  }
  if (hasFlag(args, "f", ["--force"], "o", optionsWithValue) || refspecs.some((r) => r.startsWith("+"))) {
    return "Git guard: plain force pushes can erase other people's commits. Use --force-with-lease on your own branch.";
  }
  return null;
}

const COMMIT_VAL_LONGS = new Set([
  "--message", "--file", "--reuse-message", "--reedit-message", "--template",
  "--author", "--date", "--cleanup", "--fixup", "--squash", "--pathspec-from-file",
]);
const PULL_VAL_OPTS = new Set([
  "-o", "--server-option", "--depth", "--shallow-since", "--shallow-exclude", "--negotiation-tip",
  "--upload-pack", "-s", "--strategy", "-X", "--strategy-option", "--refmap", "--cleanup",
]);
const CHECKOUT_VAL_OPTS = new Set(["-b", "-B", "-c", "-C", "--create", "--force-create", "--orphan", "-U", "--unified", "--conflict"]);

function extractBranchCreate(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") break;
    if (a.startsWith("--")) {
      const [name, ...rest] = a.split("=");
      if (["--create", "--force-create", "--orphan"].includes(name)) {
        return a.includes("=") ? rest.join("=") : (args[i + 1] ?? null);
      }
      if (!a.includes("=") && CHECKOUT_VAL_OPTS.has(name)) i++;
    } else if (a.startsWith("-") && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        if ("bBcC".includes(ch)) {
          return j < a.length - 1 ? a.slice(j + 1) : (args[i + 1] ?? null);
        }
        if (ch === "U") {
          if (j === a.length - 1) i++;
          break;
        }
      }
    }
  }
  return null;
}

function checkGit(words, state) {
  let dir = state.dir;
  let i = 0;
  for (; i < words.length && words[i].startsWith("-"); i++) {
    const w = words[i];
    if (w === "-C") dir = resolveDir(dir, words[++i] ?? ".");
    else if (w.startsWith("-C") && w.length > 2) dir = resolveDir(dir, w.slice(2));
    else if (w === "-c" || (w.startsWith("-c") && w.length > 2)) {
      const cfg = w === "-c" ? (words[++i] ?? "") : w.slice(2);
      if (/^core\.hookspath=/i.test(cfg)) {
        return "Git guard: overriding core.hooksPath skips the secret check. Fix what the hook reported, or ask the user.";
      }
    } else if (w === "--config-env" || w.startsWith("--config-env=")) {
      const cfg = w === "--config-env" ? (words[++i] ?? "") : w.slice("--config-env=".length);
      if (/^core\.hookspath=/i.test(cfg)) {
        return "Git guard: overriding core.hooksPath skips the secret check. Fix what the hook reported, or ask the user.";
      }
    } else if (["--git-dir", "--work-tree", "--namespace"].includes(w)) {
      i++;
    }
  }
  const [sub, ...args] = words.slice(i);
  if (sub === "commit" && hasFlag(args, "n", ["--no-verify"], "mFCct", COMMIT_VAL_LONGS, "uS")) {
    return "Git guard: --no-verify skips the secret check. Fix what the hook reported, or ask the user.";
  }
  if (sub === "push" && hasFlag(args, null, ["--no-verify"], "o", new Set(["--push-option", "--repo", "--receive-pack", "--exec"]))) {
    return "Git guard: --no-verify skips the secret check. Fix what the hook reported, or ask the user.";
  }

  const protectedSet = protectedBranches(dir, state);
  const branch = () => state.branches.get(dir) ?? git(["symbolic-ref", "--short", "HEAD"], dir) ?? "";
  const onProtected = () => protectedSet.has(branch());
  const overwrites = (name) =>
    protectedSet.has(name) && git(["show-ref", "--verify", `refs/heads/${name}`], dir) !== null
      ? `Git guard: this would move or overwrite '${name}'. To update it, use \`git fetch origin ${name}:${name}\`, or \`git pull --ff-only\` while on it.`
      : null;

  switch (sub) {
    case "checkout":
    case "switch": {
      if (hasFlag(args, "f", ["--force", "--discard-changes"], "bBcCU", CHECKOUT_VAL_OPTS)) {
        return `Git guard: \`git ${sub} --force\` can discard unsaved work. Ask the user first.`;
      }
      const dashAt = args.indexOf("--");
      const afterDash = dashAt >= 0 ? args.slice(dashAt + 1) : [];
      if (sub === "checkout" && afterDash.length > 0) {
        if (afterDash.some((p) => /^(?:\.\/?|:\/?)$/.test(p))) {
          return "Git guard: `git checkout -- .` can discard unsaved work. Ask the user before discarding changes.";
        }
        return null;
      }
      const created = extractBranchCreate(args);
      if (hasFlag(args, sub === "checkout" ? "B" : "C", ["--force-create"], "bcU", CHECKOUT_VAL_OPTS)) {
        const reason = overwrites(created);
        if (reason) return reason;
      }
      const pos = getPositionals(args, CHECKOUT_VAL_OPTS, "bBcCU");
      if (sub === "checkout" && !created) {
        if (pos.some((p) => /^(?:\.\/?|:\/?)$/.test(p))) {
          return "Git guard: `git checkout .` can discard unsaved work. Ask the user before discarding changes.";
        }
        if (pos.length > 1 || hasFlag(args, "p", ["--patch"])) return null; // file checkout, stays on current branch
      }
      const tracks = hasFlag(args, "t", ["--track"], "bBcCU", CHECKOUT_VAL_OPTS);
      const hasDashPrev = args.includes("-") && (dashAt < 0 || args.indexOf("-") < dashAt);
      let name;
      if (created) {
        name = created;
      } else if (hasDashPrev) {
        name = git(["rev-parse", "--abbrev-ref", "@{-1}"], dir);
      } else {
        const target = pos[0];
        name = tracks && target?.includes("/") ? target.split("/").slice(1).join("/") : target;
      }
      const isBranch =
        Boolean(created) ||
        sub === "switch" ||
        tracks ||
        hasDashPrev ||
        protectedSet.has(name) ||
        (name && git(["show-ref", "--verify", `refs/heads/${name}`], dir) !== null);
      if (isBranch && name) state.branches.set(dir, name);
      return null;
    }
    case "restore": {
      const restoreValOpts = new Set(["-s", "--source", "--conflict", "-U", "--unified"]);
      const stagedOnly = hasFlag(args, "S", ["--staged"], "sU", restoreValOpts) && !hasFlag(args, "W", ["--worktree"], "sU", restoreValOpts);
      if (stagedOnly) return null;
      const targets = args.includes("--")
        ? args.slice(args.indexOf("--") + 1)
        : getPositionals(args, restoreValOpts, "sU");
      if (targets.some((p) => /^(?:\.\/?|:\/?)$/.test(p))) {
        return "Git guard: `git restore .` can discard unsaved work. Ask the user before discarding changes.";
      }
      return null;
    }
    case "clean":
      return hasFlag(args, "n", ["--dry-run"])
        ? null
        : "Git guard: `git clean` can permanently delete untracked files. Preview with `git clean -nd` and ask the user first.";
    case "stash":
      return args[0] === "drop" || args[0] === "clear"
        ? `Git guard: \`git stash ${args[0]}\` permanently discards stashed work. Ask the user first.`
        : null;
    case "commit":
      // A new repository's first commit has to go on the default branch.
      if (onProtected() && git(["rev-parse", "--verify", "HEAD"], dir) !== null) {
        return `Git guard: this would commit to '${branch()}'. ${NEW_WORKTREE}`;
      }
      return null;
    case "push":
      return checkPush(args, branch(), protectedSet);
    case "merge":
      if (onProtected() && !hasFlag(args, null, ["--ff-only", "--abort", "--quit"])) {
        return `Git guard: this would merge into '${branch()}'. Merge the pull request on GitHub, then \`git pull --ff-only\` updates your copy.`;
      }
      return null;
    case "cherry-pick":
    case "revert":
    case "rebase":
    case "am":
      if (onProtected() && !hasFlag(args, null, ["--abort", "--quit"])) {
        return `Git guard: \`git ${sub}\` would change '${branch()}' directly. ${NEW_WORKTREE}`;
      }
      return null;
    case "pull": {
      if (!onProtected()) return null;
      if (hasFlag(args, null, ["--no-ff"], "osX", PULL_VAL_OPTS)) {
        return `Git guard: \`git pull --no-ff\` would create a merge commit on '${branch()}'. Use \`git pull --ff-only\`.`;
      }
      const refspecs = getPositionals(args, PULL_VAL_OPTS, "osX").slice(1);
      if (refspecs.some((r) => !protectedSet.has(r.split(":")[0].replace(/^refs\/heads\//, "")))) {
        return `Git guard: pulling another branch into '${branch()}' would merge into it directly. Use a pull request.`;
      }
      return null;
    }
    case "reset":
      return args.includes("--hard")
        ? "Git guard: `git reset --hard` can discard unsaved work. Ask the user before resetting."
        : null;
    case "branch": {
      const deletes = hasFlag(args, "d", ["--delete"]) || hasFlag(args, "D");
      if (deletes && getPositionals(args).some((b) => protectedSet.has(b))) return "Git guard: the default branch must not be deleted.";
      if (hasFlag(args, "D") || (deletes && hasFlag(args, "f", ["--force"]))) {
        return "Git guard: force-deleting a branch can lose commits. `node scripts/worktree.mjs cleanup <branch>` checks first.";
      }
      const force = hasFlag(args, "f", ["--force"]);
      const renames = hasFlag(args, "M") || hasFlag(args, "C") || (force && (hasFlag(args, "m", ["--move"]) || hasFlag(args, "c", ["--copy"])));
      if (force || renames) {
        // `-f <branch> [<start>]`, but `-M [<old>] <new>`.
        const name = getPositionals(args).at(renames ? -1 : 0);
        return name === branch() ? null : overwrites(name);
      }
      return null;
    }
    case "worktree":
      return args[0] === "remove" && hasFlag(args, "f", ["--force"])
        ? "Git guard: this can delete unsaved work. `node scripts/worktree.mjs cleanup <branch>` checks first."
        : null;
    case "show":
    case "cat-file":
      return args.some((a) => a.includes(":") && isBlockedSecretFile(a.slice(a.indexOf(":") + 1), dir))
        ? `Secret guard: refusing to read a secret file. ${SECRET_NAMES_HINT}`
        : null;
    case "add":
      return getPositionals(args).some((f) => isBlockedSecretFile(f, dir)) ? "Secret guard: refusing to stage a secret file." : null;
    default:
      return null;
  }
}

const DANGEROUS_DELETE_RE =
  /^(\/|~|\$HOME|\$\{HOME\}|\$env:(?:userprofile|home|homedrive)|%(?:userprofile|home|systemdrive|homedrive)%|[A-Za-z]:)$/i;

const realPath = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const contains = (outer, inner) => {
  const rel = path.relative(outer, inner);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** The project folders that a delete must not reach: the one the tool runs in, its main checkout, and the one the command moved to. */
function projectRoots({ dir, start }) {
  const roots = [...new Set([dir, start])].flatMap((from) => {
    const [top, common] = git(["rev-parse", "--show-toplevel", "--git-common-dir"], from)?.split(/\r?\n/) ?? [];
    if (!top) return [];
    const gitDir = path.resolve(from, common);
    return path.basename(gitDir) === ".git" ? [top, path.dirname(gitDir)] : [top];
  });
  return [...new Set(roots.map(realPath))];
}

/** What would be lost if `target`, or everything in it, is deleted recursively. */
function deletedWork(target, dir, roots) {
  // `*` and `src/*` empty the folder they are in.
  const named = target.replace(/(^|\/)\*+$/, "$1").replace(/^(?:~|\$HOME|\$\{HOME\}|\$env:USERPROFILE)(?=\/|$)/i, () => os.homedir());
  const full = realPath(resolveDir(dir, named || "."));
  if (contains(full, realPath(os.homedir()))) return "a home folder";
  if (roots.some((root) => contains(full, root))) return "the whole project, with any work that isn't pushed";
  if (/[\\/]\.worktrees(?:[\\/][^\\/]+)?$/.test(full)) return "a task folder, with any unsaved work. `node scripts/worktree.mjs cleanup <branch>` checks first";
  return null;
}

/** A PowerShell parameter such as -Force, whose letters aren't grouped flags as in `rm -rf`. */
const isPsParameter = (arg) => /^-[a-z]{4,}(?:[:=]|$)/i.test(arg) && !/^-[rRfFidvI]+$/.test(arg);

function checkDelete(program, args, state) {
  const flags = args.filter((a) => !isPsParameter(a));
  const recursive =
    hasFlag(flags, "r", ["--recursive"]) ||
    hasFlag(flags, "R") ||
    args.some((a) => /^-(?:rec(?:urse)?|r)$/i.test(a) || /^\/s$/i.test(a));
  if (!["rm", "rmdir", "rd", "del", "remove-item", "ri"].includes(program) || !recursive) return null;
  const targets = args.map((a) => a.replace(/^-(?:literal)?path[:=]/i, "").replace(/^["']+|["']+$/g, "").replace(/\\/g, "/"));
  const dangerous = targets.some((stripped) => {
    const target = /^\/+\**$/.test(stripped)
      ? "/"
      : stripped.replace(/(?:\/\*+|\/)+$/, "").replace(/^([A-Za-z]:)\*+$/, "$1");
    return DANGEROUS_DELETE_RE.test(target) || /(^|\/)\.git$/i.test(target);
  });
  if (dangerous) return "Git guard: refusing to delete the repository history, a home folder or a drive.";
  // cmd's switches, such as /s, look like paths.
  const paths = targets.filter((t) => t && !/^-|^\/[a-z]$/i.test(t));
  // With -Include or -Filter, PowerShell deletes only the files that match.
  if (args.some((a) => /^-(?:inc|fil)/i.test(a))) return null;
  const roots = projectRoots(state);
  const lost = paths.map((t) => deletedWork(t, state.dir, roots)).find(Boolean);
  return lost ? `Git guard: this deletes ${lost}. Ask the user first.` : null;
}

const MERGE_VAL_OPTS = new Set(["-R", "--repo", "-b", "--body", "-F", "--body-file", "-t", "--subject", "-A", "--author-email", "--match-head-commit"]);

/** Agents may merge where GitHub itself requires passing checks. Elsewhere nothing would stop a broken change, so a person decides. */
function checkMerge(args, { dir, source, deadline }) {
  if (hasFlag(args, null, ["--admin"])) return "Git guard: `--admin` merges without the required checks. Leave it out.";
  const repoAt = args.flatMap((a, i) => (/^(?:-R|--repo(?:=|$))/.test(a) ? [i] : []));
  if (repoAt.length > 1 || args.some((a) => /^-[A-Za-z]+R/.test(a)) || /\bGH_(?:REPO|HOST)\b/.test(source)) {
    return "Git guard: can't tell which repository this merges in. Name it once, as `-R owner/repo`, without GH_REPO or GH_HOST.";
  }
  const flag = args[repoAt[0]];
  const repo = !flag ? [] : ["-R", /^(?:-R|--repo)$/.test(flag) ? (args[repoAt[0] + 1] ?? "") : flag.replace(/^(?:-R|--repo=)/, "")];

  const gh = (...ghArgs) => {
    const timeout = Math.min(2500, deadline - Date.now());
    if (timeout <= 0) return null;
    const res = spawnSync("gh", ghArgs, { cwd: dir, encoding: "utf8", timeout, windowsHide: true });
    try { return res.status === 0 ? JSON.parse(res.stdout) : null; } catch { return null; }
  };
  const pr = gh("pr", "view", ...getPositionals(args, MERGE_VAL_OPTS).slice(2, 3), ...repo, "--json", "url,baseRefName");
  const [, host, name] = /^https:\/\/([^/]+)\/([^/]+\/[^/]+)\/pull\/\d+$/.exec(pr?.url ?? "") ?? [];
  if (name && pr.baseRefName) {
    const about = (endpoint) => gh("api", "--hostname", host, `repos/${name}/${endpoint}/${encodeURIComponent(pr.baseRefName)}`);
    // At any other level admins can bypass the checks, and an agent often runs with an admin's login.
    const checks = about("branches")?.protection?.required_status_checks;
    if (checks?.enforcement_level === "everyone" && checks.contexts?.length) return null;
    // shortcut: doesn't see who may bypass a ruleset, look that up if a project lets admins do it.
    const rules = about("rules/branches");
    if (Array.isArray(rules) && rules.some((rule) => rule.type === "required_status_checks")) return null;
  }
  return [
    "Git guard: GitHub doesn't require passing checks from everyone on the branch this merges into, or that couldn't be confirmed.",
    "Tell the user the pull request is ready to merge. An admin can turn the checks on with `node scripts/protect-main.mjs`.",
  ].join(" ");
}

function checkGh(args, state) {
  const optsWithVal = new Set(["-R", "--repo", "--hostname", "-H", "-F", "-f", "--field", "--raw-field", "--input", "-X", "--method", "--jq", "-q", "-t", "--template"]);
  const pos = getPositionals(args, optsWithVal);
  if (pos[0] === "pr" && pos[1] === "merge") return checkMerge(args, state);
  if (pos[0] === "api") {
    let method = null;
    let hasBody = false;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-X" || a === "--method") method = (args[++i] ?? "").toUpperCase();
      else if (a.startsWith("--method=")) method = a.slice("--method=".length).toUpperCase();
      else if (a.startsWith("-X") && a.length > 2) method = a.slice(2).toUpperCase();
      else if (/^-[fF]/.test(a) || /^--(?:field|raw-field|input)(?:=|$)/.test(a)) hasBody = true;
    }
    const effective = method || (hasBody ? "POST" : "GET");
    const mergesRest = args.some((a) => /\/pulls\/\d+\/merge\b/.test(a)) && effective !== "GET" && effective !== "HEAD";
    const mergesGraphql = args.some((a) => /\bmergePullRequest\b/.test(a));
    if (mergesRest || mergesGraphql) {
      return "Git guard: a merge through the API can skip the required checks. Use `gh pr merge`.";
    }
  }
  return null;
}

function skipWrapperArgs(args, valOpts, skipExtraPositionals = 0) {
  let i = 0;
  let skippedPos = 0;
  while (i < args.length) {
    const a = args[i];
    if (a === "--") { i++; break; }
    if (a.startsWith("-") && a.length > 1) {
      const name = a.split("=")[0];
      i++;
      if (!a.includes("=") && valOpts.has(name)) i++;
    } else if (skippedPos < skipExtraPositionals) {
      skippedPos++;
      i++;
    } else {
      break;
    }
  }
  if (skippedPos < skipExtraPositionals) i += skipExtraPositionals - skippedPos;
  return args.slice(i);
}

function checkCopy(args, dir) {
  let dest = null;
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-t" || a === "--target-directory" || /^-destination$/i.test(a)) { dest = args[++i]; }
    else if (a.startsWith("--target-directory=")) { dest = a.slice("--target-directory=".length); }
    else if (/^-(?:path|literalpath)$/i.test(a)) { pos.push(args[++i] ?? ""); }
    else if (!a.startsWith("-") && !/^\/[a-z]$/i.test(a)) { pos.push(a); }
  }
  const sources = dest ? pos : pos.slice(0, -1);
  const target = dest ?? (pos.length >= 2 ? pos[pos.length - 1] : null);
  if (sources.some((s) => isBlockedSecretFile(s, dir))) {
    return `Secret guard: refusing to read a secret file. ${SECRET_NAMES_HINT}`;
  }
  if (target && isBlockedSecretFile(target, dir)) {
    if (sources.length > 0 && sources.every(isEnvTemplate)) return null;
    return "Secret guard: refusing to write a secret file. Ask the user to create or update it.";
  }
  return null;
}

function psWriterPath(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-(?:path|literalpath|filepath)$/i.test(a)) return args[i + 1] ?? "";
    const inline = /^-(?:path|literalpath|filepath)[:=](.+)$/i.exec(a);
    if (inline) return inline[1];
  }
  return getPositionals(args, new Set(["-value", "-encoding", "-width", "-inputobject", "-variable", "-delimiter", "-stream"]), "", true)[0] ?? "";
}

function psSelectStringFiles(args) {
  const files = [];
  let hasPatternFlag = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-(?:path|literalpath)$/i.test(a)) { if (args[i + 1]) files.push(args[++i]); }
    else if (/^-(?:path|literalpath)[:=](.+)$/i.test(a)) { files.push(a.replace(/^-(?:path|literalpath)[:=]/i, "")); }
    else if (/^-pattern(?:[:=]|$)/i.test(a)) { hasPatternFlag = true; }
  }
  if (files.length) return files;
  const pos = getPositionals(args, new Set(["-pattern", "-encoding", "-context", "-culture", "-exclude", "-include"]), "", true);
  return hasPatternFlag ? pos : pos.slice(1);
}

function checkEntry({ words, redirects }, state) {
  if (redirects.some((r) => isBlockedSecretFile(r.target, state.dir))) {
    return `Secret guard: refusing to read or write a secret file. ${SECRET_NAMES_HINT}`;
  }

  const list = [...words];
  while (list.length && (PREFIX_WORDS.has(list[0]) || /^\w+=/.test(list[0]))) list.shift();
  if (!list.length) return null;
  const [program, args] = [programName(list[0]), list.slice(1)];

  if (program === "env") {
    const rest = skipWrapperArgs(args, ENV_VAL_OPTS);
    return rest.length ? checkEntry({ words: rest, redirects: [] }, state) : null;
  }
  if (program === "nice") {
    const rest = skipWrapperArgs(args, new Set(["-n", "--adjustment"]));
    return rest.length ? checkEntry({ words: rest, redirects: [] }, state) : null;
  }
  if (program === "timeout" || program === "gtimeout") {
    const rest = skipWrapperArgs(args, TIMEOUT_VAL_OPTS, 1);
    return rest.length ? checkEntry({ words: rest, redirects: [] }, state) : null;
  }
  if (program === "xargs") {
    const rest = skipWrapperArgs(args, XARGS_VAL_OPTS);
    return rest.length ? checkEntry({ words: rest, redirects: [] }, state) : null;
  }
  if (
    program === "run-quiet.mjs" ||
    program === "run-quiet.sh" ||
    (["node", "bash", "sh"].includes(program) && args.slice(0, Math.max(0, args.indexOf("--"))).some((a) => /(?:^|[\\/])run-quiet\.(?:mjs|sh)$/i.test(a)))
  ) {
    const dash = args.indexOf("--");
    if (dash >= 0 && args.length > dash + 1) {
      return checkEntry({ words: args.slice(dash + 1), redirects: [] }, state);
    }
  }

  if (["cd", "pushd", "chdir", "set-location", "sl"].includes(program)) {
    const target = args.find((a) => !/^(-\w+|\/d)$/i.test(a));
    if (target) state.dir = resolveDir(state.dir, target.replace(/^~(?=$|[\\/])/, os.homedir()));
    return null;
  }
  if (SHELLS.has(program)) {
    const at = args.findIndex((a) => /^(-\w*c|-command|\/c)$/i.test(a));
    return at >= 0 ? checkAll(args.slice(at + 1).join(" "), state) : null;
  }
  if (COPY_CMDS.has(program)) return checkCopy(args, state.dir);
  if (program === "source" || list[0] === ".") {
    const target = getPositionals(args)[0];
    if (target && isBlockedSecretFile(target, state.dir)) {
      return `Secret guard: refusing to read a secret file. ${SECRET_NAMES_HINT}`;
    }
    return null;
  }
  if (program === "tee") {
    if (getPositionals(args).some((f) => isBlockedSecretFile(f, state.dir))) {
      return "Secret guard: refusing to write a secret file. Ask the user to create or update it.";
    }
    return null;
  }
  if (PS_WRITERS.has(program)) {
    const target = psWriterPath(args);
    if (target && isBlockedSecretFile(target, state.dir)) {
      return "Secret guard: refusing to write a secret file. Ask the user to create or update it.";
    }
    return null;
  }

  let files = [];
  if (FILE_READERS.has(program)) {
    const inlinePaths = args.map((a) => /^-(?:literal)?path[:=](.+)$/i.exec(a)?.[1]).filter(Boolean);
    files = [...inlinePaths, ...getPositionals(args)];
  } else if (program === "select-string") {
    files = psSelectStringFiles(args);
  } else if (SEARCHERS.has(program)) {
    const hasExpr = hasFlag(args, "e", ["--regexp"], "gtTABCmjef", SEARCHER_VAL_OPTS) || hasFlag(args, "f", ["--file"], "gtTABCmjef", SEARCHER_VAL_OPTS);
    const pos = getPositionals(args, SEARCHER_VAL_OPTS, "gtTABCmjef");
    files = hasExpr ? pos : pos.slice(1);
    const globs = args.map((a, i) => /^(?:-g|--glob=|--iglob=|--include=)(.+)$/.exec(a)?.[1] ?? (/^(?:-g|--i?glob|--include)$/.test(args[i - 1]) ? a : ""));
    // With --files, rg lists names and never opens a file.
    if (!args.includes("--files") && globs.some(isSecretGlob)) return `Secret guard: refusing to search a secret file. ${SECRET_NAMES_HINT}`;
  } else if (program === "sed") {
    const hasExpr = hasFlag(args, "e", ["--expression"], "ef", SED_VAL_OPTS) || hasFlag(args, "f", ["--file"], "ef", SED_VAL_OPTS);
    const pos = getPositionals(args, SED_VAL_OPTS, "ef");
    files = hasExpr ? pos : pos.slice(1);
  } else if (AWK_CMDS.has(program)) {
    const hasFile = hasFlag(args, "f", ["--file"], "Fvf", AWK_VAL_OPTS);
    const pos = getPositionals(args, AWK_VAL_OPTS, "Fvf");
    files = hasFile ? pos : pos.slice(1);
  }
  if (files.some((f) => isBlockedSecretFile(f, state.dir))) {
    return `Secret guard: refusing to read a secret file. ${SECRET_NAMES_HINT}`;
  }

  if (program === "git") return checkGit(args, state);
  if (program === "gh") return checkGh(args, state);
  return checkDelete(program, args, state);
}

function checkAll(source, state) {
  for (const entry of parse(source)) {
    // A substitution runs in its own shell, so a `cd` in it doesn't carry over.
    const reason = entry.inner === undefined ? checkEntry(entry, state) : checkAll(entry.inner, { ...state });
    if (reason) return reason;
  }
  return null;
}

export function checkCommand({ command, cwd }) {
  const label = findSecret(command);
  if (label) return `Secret guard: the command contains what looks like a ${label}.`;
  // A hook has 10 seconds, and a tool may run the command when it takes longer. So all lookups on GitHub share 7.
  return checkAll(command, { dir: cwd, start: cwd, branches: new Map(), protected: new Map(), source: command, deadline: Date.now() + 7000 });
}
