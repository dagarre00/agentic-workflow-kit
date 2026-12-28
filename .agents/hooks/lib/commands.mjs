/** Lightweight shell-command accident guard. Not a security boundary (.githooks/ and GitHub enforce the boundary). */
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { findSecret, isEnvTemplate, isSecretFile } from "./secrets.mjs";

const PREFIX_WORDS = new Set(["sudo", "command", "exec", "nohup", "time", "if", "then", "else", "elif", "while", "do", "!", "{"]);
const FILE_READERS = new Set(["cat", "type", "get-content", "gc", "less", "more", "head", "tail", "bat"]);
const COPY_CMDS = new Set(["cp", "copy", "copy-item"]);
const SEARCHERS = new Set(["grep", "rg", "findstr", "select-string", "sed", "awk", "gawk", "mawk", "nawk"]);
const PS_WRITERS = new Set(["set-content", "sc", "add-content", "ac", "out-file", "tee-object"]);
const SHELLS = new Set(["bash", "sh", "zsh", "pwsh", "powershell", "cmd"]);
const NEW_BRANCH = "Work on a branch: `git switch -c <type>/<slug>`.";
const SECRET_HINT = "Use the names in .env.example or docs/wiki/deployment.md.";

/** Splits a shell line into commands ({ words, redirects }), stripping heredoc bodies and respecting quotes. */
export function parse(source) {
  const text = source.replace(/(?<!<)<<(?!<)-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?=\r?\n|$)/g, "$3");
  const commands = [];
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
        else if (c === "\\" && q === '"' && (next === '"' || next === "\\")) { tok += next; i += 2; }
        else { tok += c; i++; }
      } else if (c === '"' || c === "'") { q = c; i++; }
      else if (c === "\\" && next && /[\s"'`;|&()<>]/.test(next)) { tok += next; i += 2; }
      else if (/[\s;|&()<>\n`]/.test(c)) break;
      else { tok += c; i++; }
    }
    return tok;
  }

  for (; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && (next === '"' || next === "\\")) word += text[++i];
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= "";
    } else if ((c === "\\" || c === "`") && (next === "\n" || next === "\r")) {
      i += next === "\r" && text[i + 2] === "\n" ? 2 : 1;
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
        i += 2;
        const target = readToken();
        if (target && !/^(?:\d+|-)$/.test(target)) redirects.push({ op: `${c}&`, target });
        i--;
      } else if (c === "<" && next === "<") {
        i += text[i + 2] === "<" || text[i + 2] === "-" ? 3 : 2;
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

const programName = (word) => word.replace(/\\/g, "/").split("/").pop().replace(/\.exe$/i, "").toLowerCase();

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

function isBlockedSecretFile(file, dir) {
  if (isSecretFile(file)) return true;
  const base = String(file || "").replace(/\\/g, "/").split("/").filter(Boolean).pop()?.toLowerCase();
  if (base === ".npmrc") {
    return spawnSync("git", ["check-ignore", "-q", "--", file], { cwd: dir, timeout: 2000, windowsHide: true }).status === 0;
  }
  return false;
}

function hasFlag(args, short, longs = [], valOpts = new Set()) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") break;
    if (a.startsWith("--")) {
      const name = a.split("=")[0];
      if (longs.includes(name)) return true;
      if (!a.includes("=") && valOpts.has(name)) i++;
    } else if (a.startsWith("-") && a.length > 1) {
      if (valOpts.has(a)) { i++; continue; }
      if (short && a.slice(1).includes(short)) return true;
    }
  }
  return false;
}

function positionals(args, valOpts = new Set()) {
  const out = [];
  let afterDash = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (afterDash) { out.push(a); continue; }
    if (a === "--") { afterDash = true; continue; }
    if (a.startsWith("-") && a.length > 1) {
      const name = a.split("=")[0];
      if (!a.includes("=") && (valOpts.has(name) || valOpts.has(name.toLowerCase()))) i++;
    } else {
      out.push(a);
    }
  }
  return out;
}

function checkGit(words, state) {
  let dir = state.dir;
  let i = 0;
  for (; i < words.length && words[i].startsWith("-"); i++) {
    const w = words[i];
    if (w === "-C") dir = path.resolve(dir, words[++i] ?? ".");
    else if (w.startsWith("-C") && w.length > 2) dir = path.resolve(dir, w.slice(2));
    else if (w === "-c" || w.startsWith("-c") || w === "--config-env" || w.startsWith("--config-env=")) {
      const cfg = (w === "-c" || w === "--config-env") ? (words[++i] ?? "") : w.replace(/^(?:-c|--config-env=)/, "");
      if (/^core\.hookspath=/i.test(cfg)) {
        return "Git guard: overriding core.hooksPath skips the secret check. Fix what the hook reported, or ask the user.";
      }
    } else if (["--git-dir", "--work-tree", "--namespace"].includes(w)) {
      i++;
    }
  }
  const [sub, ...args] = words.slice(i);
  if ((sub === "commit" && hasFlag(args, "n", ["--no-verify"], new Set(["-m", "--message", "-F", "--file"]))) ||
      (sub === "push" && hasFlag(args, null, ["--no-verify"]))) {
    return "Git guard: --no-verify skips the secret check. Fix what the hook reported, or ask the user.";
  }

  const protectedSet = protectedBranches(dir, state);
  const branch = () => state.branches.get(dir) ?? git(["symbolic-ref", "--short", "HEAD"], dir) ?? "";
  const onProtected = () => protectedSet.has(branch());

  switch (sub) {
    case "checkout":
    case "switch": {
      if (hasFlag(args, "f", ["--force", "--discard-changes"])) {
        return `Git guard: \`git ${sub} --force\` can discard unsaved work. Ask the user first.`;
      }
      const dashAt = args.indexOf("--");
      const afterDash = dashAt >= 0 ? args.slice(dashAt + 1) : [];
      if (sub === "checkout" && afterDash.some((p) => /^(?:\.\/?|:\/?)$/.test(p))) {
        return "Git guard: `git checkout -- .` can discard unsaved work. Ask the user first.";
      }
      const valOpts = new Set(["-b", "-B", "-c", "-C", "--create", "--force-create", "--orphan"]);
      let created = null;
      for (let j = 0; j < args.length && args[j] !== "--"; j++) {
        const a = args[j];
        if (valOpts.has(a)) { created = args[j + 1] ?? null; break; }
        const m = /^(?:--(?:create|force-create|orphan)=|-[bBcC])(.+)$/.exec(a);
        if (m) { created = m[1]; break; }
      }
      const pos = positionals(args, valOpts);
      if (sub === "checkout" && !created && pos.some((p) => /^(?:\.\/?|:\/?)$/.test(p))) {
        return "Git guard: `git checkout .` can discard unsaved work. Ask the user first.";
      }
      const next = created || (args.includes("-") ? git(["rev-parse", "--abbrev-ref", "@{-1}"], dir) : pos[0]?.replace(/^origin\//, ""));
      if (next && (created || sub === "switch" || protectedSet.has(next) || git(["show-ref", "--verify", `refs/heads/${next}`], dir) !== null)) {
        state.branches.set(dir, next);
      }
      return null;
    }
    case "restore": {
      const stagedOnly = hasFlag(args, "S", ["--staged"]) && !hasFlag(args, "W", ["--worktree"]);
      if (stagedOnly) return null;
      const targets = args.includes("--") ? args.slice(args.indexOf("--") + 1) : positionals(args, new Set(["-s", "--source"]));
      return targets.some((p) => /^(?:\.\/?|:\/?)$/.test(p))
        ? "Git guard: `git restore .` can discard unsaved work. Ask the user first."
        : null;
    }
    case "clean":
      return hasFlag(args, "n", ["--dry-run"]) ? null : "Git guard: `git clean` deletes untracked files. Preview with `git clean -nd` and ask the user first.";
    case "stash":
      return args[0] === "drop" || args[0] === "clear" ? `Git guard: \`git stash ${args[0]}\` permanently discards stashed work. Ask the user first.` : null;
    case "commit":
      return onProtected() && git(["rev-parse", "--verify", "HEAD"], dir) !== null
        ? `Git guard: this would commit to '${branch()}'. ${NEW_BRANCH}`
        : null;
    case "push": {
      const valOpts = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
      const hasRepo = args.some((a) => a === "--repo" || a.startsWith("--repo="));
      const pos = positionals(args, valOpts);
      const refspecs = hasRepo ? pos : pos.slice(1);
      const cur = branch();
      const dests = (refspecs.length ? refspecs : (hasFlag(args, null, ["--tags"], valOpts) ? [] : [cur]))
        .map((r) => r.replace(/^\+/, "").split(":").pop().replace(/^refs\/heads\//, ""))
        .map((r) => (r === "HEAD" || r === "@" ? cur : r));
      if (dests.some((d) => protectedSet.has(d)) || hasFlag(args, null, ["--all", "--mirror", "--branches"], valOpts)) {
        return "Git guard: main only changes through a pull request that a person merges. Push your branch and open one.";
      }
      if (hasFlag(args, "f", ["--force"], valOpts) || refspecs.some((r) => r.startsWith("+"))) {
        return "Git guard: plain force pushes can erase commits. Use --force-with-lease on your own branch.";
      }
      return null;
    }
    case "merge":
      return onProtected() && !hasFlag(args, null, ["--ff-only", "--abort", "--quit"])
        ? `Git guard: this would merge into '${branch()}'. A person merges PRs; use \`git pull --ff-only\` after.`
        : null;
    case "cherry-pick":
    case "revert":
    case "rebase":
    case "am":
      return onProtected() && !hasFlag(args, null, ["--abort", "--quit"])
        ? `Git guard: \`git ${sub}\` would change '${branch()}' directly. ${NEW_BRANCH}`
        : null;
    case "reset":
      return args.includes("--hard") ? "Git guard: `git reset --hard` can discard unsaved work. Ask the user first." : null;
    case "branch": {
      const deletes = hasFlag(args, "d", ["--delete"]) || hasFlag(args, "D");
      if (deletes && positionals(args).some((b) => protectedSet.has(b))) return "Git guard: the default branch must not be deleted.";
      if (hasFlag(args, "D") || (deletes && hasFlag(args, "f", ["--force"]))) return "Git guard: force-deleting a branch can lose commits. Use `git branch -d` or ask the user.";
      return null;
    }
    case "worktree":
      return args[0] === "remove" && hasFlag(args, "f", ["--force"]) ? "Git guard: `git worktree remove --force` can discard unsaved work. Ask the user first." : null;
    case "add":
      return positionals(args).some((f) => isBlockedSecretFile(f, dir)) ? "Secret guard: refusing to stage a secret file." : null;
    default:
      return null;
  }
}

function checkGh(args) {
  const pos = positionals(args, new Set(["-R", "--repo", "--hostname", "-H", "-F", "-f", "--field", "--raw-field", "--input", "-X", "--method", "--jq", "-q", "-t", "--template"]));
  if (pos[0] === "pr" && pos[1] === "merge") return "Git guard: a person merges pull requests. Tell the user it is ready for review.";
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
    if (mergesRest || mergesGraphql) return "Git guard: a person merges pull requests. Tell the user it is ready for review.";
  }
  return null;
}

const DANGEROUS_DELETE_RE = /^(\/|~|\$HOME|\$\{HOME\}|\$env:(?:userprofile|home|homedrive)|%(?:userprofile|home|systemdrive|homedrive)%|[A-Za-z]:)$/i;

function checkDelete(program, args) {
  const recursive = hasFlag(args, "r", ["--recursive"]) || hasFlag(args, "R") || args.some((a) => /^-(?:rec(?:urse)?|r)$/i.test(a) || /^\/s$/i.test(a));
  if (!["rm", "rmdir", "rd", "del", "remove-item", "ri"].includes(program) || !recursive) return null;
  const dangerous = args.some((a) => {
    const stripped = a.replace(/^-(?:literal)?path[:=]/i, "").replace(/^["']+|["']+$/g, "").replace(/\\/g, "/");
    const target = /^\/+\**$/.test(stripped) ? "/" : stripped.replace(/(?:\/\*+|\/)+$/, "").replace(/^([A-Za-z]:)\*+$/, "$1");
    return DANGEROUS_DELETE_RE.test(target) || /(^|\/)\.git$/i.test(target);
  });
  return dangerous ? "Git guard: refusing to delete repository history, a home folder, or a drive." : null;
}

function checkCopy(args, dir) {
  const pos = positionals(args, new Set(["-t", "--target-directory", "-destination"]));
  const destFlag = args.findIndex((a) => a === "-t" || a === "--target-directory" || /^-destination$/i.test(a));
  const target = destFlag >= 0 ? args[destFlag + 1] : (pos.length >= 2 ? pos[pos.length - 1] : null);
  const sources = destFlag >= 0 ? pos : pos.slice(0, -1);
  if (sources.some((s) => isBlockedSecretFile(s, dir))) return `Secret guard: refusing to read a secret file. ${SECRET_HINT}`;
  if (target && isBlockedSecretFile(target, dir) && !(sources.length > 0 && sources.every(isEnvTemplate))) {
    return "Secret guard: refusing to write a secret file. Ask the user to create or update it.";
  }
  return null;
}

function unwrapPrefix(args, valOpts, skipPos = 0) {
  let i = 0;
  let skipped = 0;
  while (i < args.length) {
    const a = args[i];
    if (a === "--") { i++; break; }
    if (a.startsWith("-") && a.length > 1) {
      const name = a.split("=")[0];
      i++;
      if (!a.includes("=") && valOpts.has(name)) i++;
    } else if (/^\w+=/.test(a) && skipPos === 0) {
      i++;
    } else if (skipped < skipPos) {
      skipped++;
      i++;
    } else {
      break;
    }
  }
  return args.slice(i);
}

function checkEntry({ words, redirects }, state) {
  if (redirects.some((r) => isBlockedSecretFile(r.target, state.dir))) {
    return `Secret guard: refusing to read or write a secret file. ${SECRET_HINT}`;
  }
  const list = [...words];
  while (list.length && (PREFIX_WORDS.has(list[0]) || /^\w+=/.test(list[0]))) list.shift();
  if (!list.length) return null;
  const [program, args] = [programName(list[0]), list.slice(1)];

  if (program === "env" || program === "nice" || program === "xargs") {
    const valOpts = new Set(["-u", "--unset", "-C", "--chdir", "-S", "-n", "--adjustment", "-I", "-L", "-P", "-d", "-E", "-a"]);
    const rest = unwrapPrefix(args, valOpts);
    return rest.length ? checkEntry({ words: rest, redirects: [] }, state) : null;
  }
  if (program === "timeout" || program === "gtimeout") {
    const rest = unwrapPrefix(args, new Set(["-k", "--kill-after", "-s", "--signal"]), 1);
    return rest.length ? checkEntry({ words: rest, redirects: [] }, state) : null;
  }
  if (program === "run-quiet.mjs" || (program === "node" && args.slice(0, Math.max(0, args.indexOf("--"))).some((a) => /(?:^|[\\/])run-quiet\.mjs$/i.test(a)))) {
    const dash = args.indexOf("--");
    if (dash >= 0 && args.length > dash + 1) return checkEntry({ words: args.slice(dash + 1), redirects: [] }, state);
  }
  if (["cd", "pushd", "chdir", "set-location", "sl"].includes(program)) {
    const target = args.find((a) => !/^(-\w+|\/d)$/i.test(a));
    if (target) state.dir = path.resolve(state.dir, target.replace(/^~(?=$|[\\/])/, os.homedir()));
    return null;
  }
  if (SHELLS.has(program)) {
    const at = args.findIndex((a) => /^(-\w*c|-command|\/c)$/i.test(a));
    return at >= 0 ? checkAll(args.slice(at + 1).join(" "), state) : null;
  }
  if (COPY_CMDS.has(program)) return checkCopy(args, state.dir);
  if (program === "source" || list[0] === ".") {
    const target = positionals(args)[0];
    return target && isBlockedSecretFile(target, state.dir) ? `Secret guard: refusing to read a secret file. ${SECRET_HINT}` : null;
  }
  if (program === "tee" || PS_WRITERS.has(program)) {
    const inline = args.map((a) => /^-(?:path|literalpath|filepath)[:=](.+)$/i.exec(a)?.[1]).filter(Boolean);
    const targets = [...inline, ...positionals(args, new Set(["-value", "-encoding", "-inputobject", "-variable"]))];
    return targets.some((f) => isBlockedSecretFile(f, state.dir)) ? "Secret guard: refusing to write a secret file. Ask the user to create or update it." : null;
  }
  if (FILE_READERS.has(program) || SEARCHERS.has(program)) {
    const inline = args.map((a) => /^-(?:literal)?path[:=](.+)$/i.exec(a)?.[1]).filter(Boolean);
    const pos = positionals(args, new Set(["-e", "--regexp", "-f", "--file", "-g", "--glob", "-t", "--type", "-F", "-v", "-pattern"]));
    const files = FILE_READERS.has(program) ? [...inline, ...pos] : [...inline, ...(pos.length > 1 ? pos.slice(1) : pos)];
    if (files.some((f) => isBlockedSecretFile(f, state.dir))) return `Secret guard: refusing to read a secret file. ${SECRET_HINT}`;
  }
  if (program === "git") return checkGit(args, state);
  if (program === "gh") return checkGh(args);
  return checkDelete(program, args);
}

function checkAll(source, state) {
  for (const entry of parse(source)) {
    const reason = checkEntry(entry, state);
    if (reason) return reason;
  }
  return null;
}

export function checkCommand({ command, cwd }) {
  const label = findSecret(command);
  if (label) return `Secret guard: the command contains what looks like a ${label}.`;
  return checkAll(command, { dir: cwd, branches: new Map(), protected: new Map() });
}
