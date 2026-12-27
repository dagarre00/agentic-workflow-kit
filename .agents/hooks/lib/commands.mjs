/** Shell-command rules for the guard. Works on bash, PowerShell and cmd syntax. */
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { findSecret, isEnvFile, isSecretFile } from "./secrets.mjs";

const PROTECTED = new Set(["main", "master"]);
const PREFIX_WORDS = new Set(["sudo", "env", "command", "exec", "nohup", "time", "if", "then", "else", "elif", "while", "do", "!", "{"]);
const FILE_READERS = new Set(["cat", "type", "get-content", "gc", "less", "more", "head", "tail", "bat", "cp", "copy", "copy-item"]);
const SEARCHERS = new Set(["grep", "rg", "findstr", "select-string"]); // the first word is the pattern, not a file
const SHELLS = new Set(["bash", "sh", "zsh", "pwsh", "powershell", "cmd"]);
const NEW_WORKTREE = "Work on a branch: `node scripts/worktree.mjs new <type>/<slug>`.";

/** Splits a command line into commands, each a list of words. Quoted text stays in one word. */
export function parse(source) {
  // A here-document's body is data, not commands.
  const text = source.replace(/(?<!<)<<(?!<)-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?=\r?\n|$)/g, "$3");
  const commands = [];
  let words = [];
  let word = null;
  let quote = "";
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && next === '"') word += text[++i];
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= "";
    } else if ((c === "\\" || c === "`") && (next === "\n" || next === "\r")) {
      i += next === "\r" ? 2 : 1; // line continuation
    } else if (c === "\\" && next && /[\s"']/.test(next)) {
      word = (word ?? "") + text[++i];
    } else if (c === "#" && word === null) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (/[;|&()\n]/.test(c)) {
      endCommand();
    } else if (/[\s<>]/.test(c)) {
      endWord();
    } else {
      word = (word ?? "") + c;
    }
  }
  endCommand();
  return commands;
}

function git(args, cwd) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 2000, windowsHide: true });
  return res.status === 0 ? res.stdout.trim() : null;
}

const programName = (word) => word.replace(/\\/g, "/").split("/").pop().replace(/\.exe$/i, "").toLowerCase();
/** True for `--long` or for a short flag, alone or grouped as in `-fu`. */
const hasFlag = (args, short, ...long) =>
  args.some((a) => long.includes(a.split("=")[0]) || (short && /^-[A-Za-z]+$/.test(a) && a.slice(1).includes(short)));
const positionals = (args) => args.filter((a) => !a.startsWith("-"));

function checkPush(args, currentBranch) {
  const optionsWithValue = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
  const [, ...refspecs] = positionals(args.filter((a, i) => !optionsWithValue.has(args[i - 1])));
  const destinations = (refspecs.length ? refspecs : [currentBranch])
    .map((r) => r.replace(/^\+/, "").split(":").pop().replace(/^refs\/heads\//, ""))
    .map((r) => (r === "HEAD" || r === "@" ? currentBranch : r));

  if (destinations.some((d) => PROTECTED.has(d)) || hasFlag(args, null, "--all", "--mirror", "--branches")) {
    return "Git guard: main only changes through a pull request that a person merges. Push your branch and open one.";
  }
  if (hasFlag(args, "f", "--force") || refspecs.some((r) => r.startsWith("+"))) {
    return "Git guard: plain force pushes can erase other people's commits. Use --force-with-lease on your own branch.";
  }
  return null;
}

function checkGit(words, state, env) {
  let dir = state.dir;
  let i = 0;
  for (; i < words.length && words[i].startsWith("-"); i++) {
    if (words[i] === "-C") dir = path.resolve(dir, words[++i] ?? ".");
    else if (["-c", "--git-dir", "--work-tree", "--namespace"].includes(words[i])) i++;
  }
  const [sub, ...args] = words.slice(i);
  if ((sub === "commit" || sub === "push") && (args.includes("--no-verify") || (sub === "commit" && args.includes("-n")))) {
    return "Git guard: --no-verify skips the secret check. Fix what the hook reported, or ask the user.";
  }
  const branch = () => state.branches.get(dir) ?? git(["symbolic-ref", "--short", "HEAD"], dir) ?? "";
  const onProtected = () => PROTECTED.has(branch());

  switch (sub) {
    case "checkout":
    case "switch": {
      const createAt = args.findIndex((a) => ["-b", "-B", "-c", "-C", "--create", "--orphan"].includes(a));
      const name = createAt >= 0 ? args[createAt + 1] : positionals(args)[0];
      const isBranch = createAt >= 0 || PROTECTED.has(name) || (name && git(["show-ref", "--verify", `refs/heads/${name}`], dir) !== null);
      if (isBranch && !args.includes("--")) state.branches.set(dir, name);
      return null;
    }
    case "commit":
      // A new repository's first commit has to go on main.
      if (onProtected() && !env.includes("ALLOW_MAIN_COMMIT=1") && git(["rev-parse", "--verify", "HEAD"], dir) !== null) {
        return `Git guard: this would commit to '${branch()}'. ${NEW_WORKTREE}`;
      }
      return null;
    case "push":
      return checkPush(args, branch());
    case "merge":
      if (onProtected() && !hasFlag(args, null, "--ff-only", "--abort", "--quit") && !env.includes("ALLOW_AGENT_MERGE=1")) {
        return `Git guard: this would merge into '${branch()}'. A person merges the pull request, then \`git pull --ff-only\` updates your copy.`;
      }
      return null;
    case "reset":
      return args.includes("--hard") && onProtected() ? `Git guard: \`git reset --hard\` on '${branch()}' can discard work.` : null;
    case "branch": {
      const deletes = hasFlag(args, "d", "--delete") || hasFlag(args, "D");
      if (deletes && positionals(args).some((b) => PROTECTED.has(b))) return "Git guard: main must not be deleted.";
      if (hasFlag(args, "D") || (deletes && hasFlag(args, "f", "--force"))) {
        return "Git guard: force-deleting a branch can lose commits. `node scripts/worktree.mjs cleanup <branch>` checks first.";
      }
      return null;
    }
    case "worktree":
      return args[0] === "remove" && hasFlag(args, "f", "--force")
        ? "Git guard: this can delete unsaved work. `node scripts/worktree.mjs cleanup <branch>` checks first."
        : null;
    case "add":
      return positionals(args).some(isSecretFile) ? "Secret guard: refusing to stage a secret file." : null;
    default:
      return null;
  }
}

function checkDelete(program, args) {
  const recursive = hasFlag(args, "r", "--recursive") || hasFlag(args, "R") || args.some((a) => /^(-recurse|\/s)$/i.test(a));
  if (!["rm", "rmdir", "rd", "del", "remove-item", "ri"].includes(program) || !recursive) return null;
  const dangerous = args.some((a) => /^(\/|\/\*|~\/?|\$HOME\/?|[A-Za-z]:[\\/]?)$/.test(a) || /(^|[\\/])\.git[\\/]?$/.test(a));
  return dangerous ? "Git guard: refusing to delete the repository history, a home folder or a drive." : null;
}

function checkGh(args) {
  const joined = args.join(" ");
  const merges = /(^| )pr merge\b/.test(joined) || (/(^| )api /.test(joined) && /\/pulls\/\d+\/merge\b/.test(joined));
  return merges ? "Git guard: a person merges pull requests. Tell the user it is ready for review." : null;
}

function checkWords(words, state) {
  const env = [];
  while (words.length && (PREFIX_WORDS.has(words[0]) || /^\w+=/.test(words[0]))) env.push(words.shift());
  if (!words.length) return null;
  const [program, args] = [programName(words[0]), words.slice(1)];

  if (["cd", "pushd", "chdir", "set-location", "sl"].includes(program)) {
    const target = args.find((a) => !/^(-\w+|\/d)$/i.test(a));
    if (target) state.dir = path.resolve(state.dir, target.replace(/^~(?=$|[\\/])/, os.homedir()));
    return null;
  }
  if (SHELLS.has(program)) {
    const at = args.findIndex((a) => /^(-\w*c|-command|\/c)$/i.test(a));
    return at >= 0 ? checkAll(args.slice(at + 1).join(" "), state) : null;
  }
  const files = FILE_READERS.has(program) ? args : SEARCHERS.has(program) ? positionals(args).slice(1) : [];
  if (files.some(isEnvFile)) {
    return "Secret guard: .env holds secret values. Use the names in .env.example or docs/wiki/deployment/inventory.md.";
  }
  if (program === "git") return checkGit(args, state, env);
  if (program === "gh" && !env.includes("ALLOW_AGENT_MERGE=1")) return checkGh(args);
  return checkDelete(program, args);
}

function checkAll(source, state) {
  for (const words of parse(source)) {
    const reason = checkWords(words, state);
    if (reason) return reason;
  }
  return null;
}

export function checkCommand({ command, cwd }) {
  const label = findSecret(command);
  if (label) return `Secret guard: the command contains what looks like a ${label}.`;
  return checkAll(command, { dir: cwd, branches: new Map() });
}
