#!/usr/bin/env node
/**
 * Unified PreToolUse Hook — Cross-platform (macOS, Linux, Windows).
 * Single Source of Truth for Antigravity (agy), Claude Code, and OpenAI Codex.
 *
 * Enforces (in order):
 *   1. Git safety guardrails (protect main/master, human merge gate, safe branch deletion).
 *   2. Secret & docs/wiki/deployment/inventory.md zero-secret enforcement.
 *   3. Context-pollution read guardrails (block vendored/build/lockfile dumps).
 *   4. Transparent RTK (Rust Token Killer) rewriting when `rtk` is installed.
 *
 * Zero external dependencies (Node.js built-ins only).
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const PROTECTED_BRANCHES = new Set(["main", "master"]);

const NOISY_READ_SEGMENTS = [
  "/node_modules/",
  "/.venv/",
  "/venv/",
  "/dist/",
  "/build/",
  "/.next/",
  "/target/",
  "/__pycache__/",
  "/.tmp/logs/",
];

const NOISY_READ_FILENAMES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "Cargo.lock",
  "poetry.lock",
  "bun.lockb",
]);

const SECRET_PATTERNS = [
  [/ghp_[A-Za-z0-9]{20,}/, "GitHub personal access token"],
  [/github_pat_[A-Za-z0-9_]{20,}/, "GitHub fine-grained PAT"],
  [/sk-ant-[A-Za-z0-9_-]{20,}/, "Anthropic API key"],
  [/sk-[A-Za-z0-9]{24,}/, "API secret key (sk-...)"],
  [/AKIA[0-9A-Z]{16}/, "AWS access key ID"],
  [/AIza[0-9A-Za-z_-]{35}/, "Google API key"],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, "Private key block"],
];

const INVENTORY_VALUE_PATTERN =
  /(?:api[_-]?key|secret|token|password|private[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9/+_=-]{16,}['"]?/i;

function detectHarness(payload) {
  return Object.prototype.hasOwnProperty.call(payload, "toolCall")
    ? "antigravity"
    : "claude_codex";
}

function emitAllow(harness, toolInput, rewrittenCmd) {
  if (harness === "antigravity") {
    const out = rewrittenCmd
      ? {
          decision: "allow",
          reason: "Rewritten by rtk for token optimization.",
          overwrite: { CommandLine: rewrittenCmd },
        }
      : { decision: "allow" };
    process.stdout.write(JSON.stringify(out));
    return;
  }
  if (rewrittenCmd) {
    const updated = { ...(toolInput || {}), command: rewrittenCmd };
    const out = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        permissionDecisionReason: "RTK token optimization",
        updatedInput: updated,
      },
    };
    process.stdout.write(JSON.stringify(out));
  }
}

function emitDeny(harness, reason) {
  const out =
    harness === "antigravity"
      ? { decision: "deny", reason }
      : {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: reason,
          },
        };
  process.stdout.write(JSON.stringify(out));
}

function normalizePath(p) {
  return "/" + String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function currentGitBranch(cwd) {
  try {
    const res = spawnSync("git", ["symbolic-ref", "--short", "HEAD"], {
      cwd: cwd || process.cwd(),
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
    });
    return res.status === 0 ? res.stdout.trim() : "";
  } catch {
    return "";
  }
}

function checkReadPath(pathStr) {
  if (!pathStr) return null;
  const normalized = normalizePath(pathStr);
  const name = path.posix.basename(normalized);
  if (
    NOISY_READ_FILENAMES.has(name) ||
    name.endsWith(".min.js") ||
    name.endsWith(".min.css")
  ) {
    return (
      `Context-hygiene guard: blocked reading noisy generated/lock file '${name}'. ` +
      "Use `docs/wiki/index.md`, `rg -l`, or inspect targeted manifest files instead."
    );
  }
  for (const seg of NOISY_READ_SEGMENTS) {
    if (normalized.includes(seg)) {
      return (
        `Context-hygiene guard: blocked reading inside '${seg.slice(1, -1)}/' to prevent context pollution. ` +
        "If inspecting a failure log, read only the error summary via shell."
      );
    }
  }
  return null;
}

function checkWriteTargetAndContent(pathStr, content) {
  if (pathStr) {
    const normalized = normalizePath(pathStr);
    const name = path.posix.basename(normalized);
    if (
      (name === ".env" || name.startsWith(".env.")) &&
      ![".env.example", ".env.template", ".env.sample"].includes(name)
    ) {
      return `Secret guard: refusing to write real environment secret file '${name}'. Document secret names only in docs/wiki/deployment/inventory.md.`;
    }
    if (name.endsWith(".pem") || name.endsWith(".key")) {
      return `Secret guard: refusing to write private key file '${name}'.`;
    }
  }

  if (content) {
    for (const [pat, label] of SECRET_PATTERNS) {
      if (pat.test(content)) {
        return `Secret guard: detected potential ${label} in file content. Never write raw secrets into repository files or docs.`;
      }
    }
    if (pathStr && normalizePath(pathStr).endsWith("deployment/inventory.md")) {
      if (INVENTORY_VALUE_PATTERN.test(content)) {
        return "Secret guard: docs/wiki/deployment/inventory.md must list secret NAMES, vaults, and owners ONLY—never secret values.";
      }
    }
  }
  return null;
}

function splitShellSegments(cmd) {
  return String(cmd || "")
    .split(/(?:&&|\|\||;|\r?\n)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function checkShellCommand(cmd, cwd) {
  if (!cmd || !cmd.trim()) return null;
  const branch = currentGitBranch(cwd);
  const segments = splitShellSegments(cmd);

  for (const seg of segments) {
    // Strip POSIX env prefixes (FOO=1 cmd) or PowerShell env assignments ($env:FOO='1')
    const cleaned = seg
      .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/, "")
      .replace(/^&\s+/, "")
      .trim();
    const allowMainCommit = seg.includes("ALLOW_MAIN_COMMIT=1");
    const allowAgentMerge = seg.includes("ALLOW_AGENT_MERGE=1");

    // 1. Catastrophic repo damage (POSIX & PowerShell)
    if (
      /\brm\s+-[^\s]*r[^\s]*f[^\s]*\s+\.git\b|\brm\s+-rf\s+\/\s*$|Remove-Item\b.*\b\.git\b.*-Recurse/i.test(
        cleaned
      )
    ) {
      return "Git guard: blocked destructive removal of .git or root filesystem.";
    }

    // 2. Direct commit on main/master
    if (
      /^git(?:\.exe)?\b.*\bcommit\b/i.test(cleaned) &&
      PROTECTED_BRANCHES.has(branch) &&
      !allowMainCommit
    ) {
      return (
        `Git guard: direct commits on protected branch '${branch}' are blocked. ` +
        "Create an isolated task branch/worktree first via `node scripts/worktree.mjs new <type>/<slug>`."
      );
    }

    // 3. Push protections (force push or direct push to main/master)
    if (/^git(?:\.exe)?\b.*\bpush\b/i.test(cleaned)) {
      const isForce =
        /(^|\s)(--force|-f|--force-with-lease|-[a-zA-Z]*f[a-zA-Z]*)(\s|$)/.test(
          cleaned
        );
      const targetsProtected =
        /(^|\s)(\+?main|\+?master|HEAD:main|HEAD:master|refs\/heads\/main|refs\/heads\/master)(\s|$)/.test(
          cleaned
        );
      if (targetsProtected || PROTECTED_BRANCHES.has(branch)) {
        return (
          "Git guard: direct or force pushes to main/master are blocked (human merge gate + GitHub Free protection). " +
          "Push a feature branch and open a PR instead."
        );
      }
      if (isForce && !/--force-with-lease\b/.test(cleaned)) {
        return (
          "Git guard: raw `git push --force` / `-f` is blocked. " +
          "After rebasing your own feature branch, use `git push --force-with-lease`."
        );
      }
    }

    // 4. Human merge gate on main
    if (/^gh(?:\.exe)?\s+pr\s+merge\b/i.test(cleaned) && !allowAgentMerge) {
      return (
        "Git guard: human approval & merge gate active — agents must NOT run `gh pr merge` on main. " +
        "Complete adversarial review rounds, apply label `ready-for-human`, and notify the human reviewer."
      );
    }

    if (
      /^git(?:\.exe)?\b.*\bmerge\b/i.test(cleaned) &&
      PROTECTED_BRANCHES.has(branch) &&
      !allowAgentMerge
    ) {
      return (
        `Git guard: merging directly into local '${branch}' is blocked. ` +
        "Human approves & squash-merges PRs on GitHub; agents sync via `git pull --ff-only` afterward."
      );
    }

    // 5. Hard reset on protected branches
    if (
      /^git(?:\.exe)?\b.*\breset\s+--hard\b/i.test(cleaned) &&
      PROTECTED_BRANCHES.has(branch)
    ) {
      return `Git guard: \`git reset --hard\` on protected branch '${branch}' is blocked.`;
    }

    // 6. Branch deletion guard
    if (/^git(?:\.exe)?\b.*\bbranch\b.*\s(-D|-d|--delete)\b/i.test(cleaned)) {
      if (/(^|\s)(main|master)(\s|$)/.test(cleaned)) {
        return "Git guard: deleting protected branch main/master is forbidden.";
      }
      if (/(^|\s)-D(\s|$)/.test(cleaned) && !cmd.includes("worktree.")) {
        return (
          "Git guard: force-deleting branches with `git branch -D` directly is blocked to prevent lost work. " +
          "Use `node scripts/worktree.mjs cleanup <branch>` so PR merge status is verified first."
        );
      }
    }

    // 7. Staging or dumping secret files (POSIX & PowerShell)
    if (/^git(?:\.exe)?\b.*\badd\b/i.test(cleaned)) {
      if (
        /(^|\s)(\.env(\.[A-Za-z0-9_-]+)?|[^\s]+\.(pem|key))(\s|$)/i.test(cleaned) &&
        !/\.env\.(example|template|sample)\b/i.test(cleaned)
      ) {
        return "Secret guard: refusing to stage .env or private key files.";
      }
    }

    if (
      /^(?:cat|type|Get-Content|gc)\b.*\s(\.?[\\/])?\.env(\.[A-Za-z0-9_-]+)?(\s|$)/i.test(
        cleaned
      ) &&
      !/\.env\.(example|template|sample)\b/i.test(cleaned)
    ) {
      return "Secret guard: refusing to dump .env secret values into agent context.";
    }

    // 8. Inline secret tokens in shell commands
    for (const [pat, label] of SECRET_PATTERNS) {
      if (pat.test(cleaned)) {
        return `Secret guard: detected potential ${label} in shell command.`;
      }
    }
  }

  return null;
}

function tryRtkRewrite(cmd) {
  if (process.env.RTK_DISABLED === "1") return null;
  const stripped = String(cmd || "").trim();
  if (!stripped || /^rtk(\.exe)?\s/i.test(stripped)) return null;
  if (
    [
      "scripts/run-quiet.",
      "scripts/worktree.",
      "scripts/wiki-lint.",
      "scripts/doctor.",
      "scripts\\run-quiet.",
      "scripts\\worktree.",
    ].some((tok) => stripped.includes(tok))
  ) {
    return null;
  }

  try {
    const res = spawnSync("rtk", ["rewrite", "--", stripped], {
      input: "",
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
    });
    if (res.error) return null;
    const rewritten = (res.stdout || "").trim();
    if ((res.status === 0 || res.status === 3) && rewritten && rewritten !== stripped) {
      return rewritten;
    }
  } catch {
    return null;
  }
  return null;
}

function main() {
  let raw = "";
  try {
    raw = fs.readFileSync(0, "utf8").trim();
  } catch {
    return 0;
  }
  if (!raw) return 0;

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return 0;
  }

  const harness = detectHarness(payload);
  const cwd = payload.cwd;

  if (harness === "antigravity") {
    const tc = payload.toolCall || {};
    const toolName = String(tc.name || "");
    const args = tc.args || {};

    if (toolName === "run_command") {
      const cmd = String(args.CommandLine || "");
      const cmdCwd = String(args.Cwd || cwd || "") || undefined;
      const reason = checkShellCommand(cmd, cmdCwd);
      if (reason) {
        emitDeny(harness, reason);
        return 0;
      }
      const rewritten = tryRtkRewrite(cmd);
      emitAllow(harness, null, rewritten);
      return 0;
    }
    if (toolName === "view_file") {
      const reason = checkReadPath(String(args.AbsolutePath || ""));
      if (reason) {
        emitDeny(harness, reason);
        return 0;
      }
    }
    if (
      ["write_to_file", "replace_file_content", "multi_replace_file_content"].includes(
        toolName
      )
    ) {
      const target = String(args.TargetFile || "");
      const content = String(
        args.CodeContent ||
          args.ReplacementContent ||
          (args.ReplacementChunks ? JSON.stringify(args.ReplacementChunks) : "")
      );
      const reason = checkWriteTargetAndContent(target, content);
      if (reason) {
        emitDeny(harness, reason);
        return 0;
      }
    }
    emitAllow(harness, null, null);
    return 0;
  }

  // Claude Code & Codex (includes Windows native PowerShell tool!)
  const toolName = String(payload.tool_name || "");
  const toolInput = payload.tool_input || {};

  if (["Bash", "bash", "shell", "Shell", "PowerShell", "powershell"].includes(toolName)) {
    const cmd = String(toolInput.command || "");
    const reason = checkShellCommand(cmd, cwd);
    if (reason) {
      emitDeny(harness, reason);
      return 0;
    }
    // Rewrite only Bash/sh commands via RTK (avoid rewriting PowerShell cmdlets)
    if (toolName.toLowerCase() !== "powershell") {
      const rewritten = tryRtkRewrite(cmd);
      if (rewritten) emitAllow(harness, toolInput, rewritten);
    }
    return 0;
  }

  if (["Read", "read_file"].includes(toolName)) {
    const reason = checkReadPath(String(toolInput.file_path || toolInput.path || ""));
    if (reason) {
      emitDeny(harness, reason);
      return 0;
    }
  }

  if (["Write", "Edit", "MultiEdit", "apply_patch"].includes(toolName)) {
    const target = String(toolInput.file_path || toolInput.path || "");
    const content = String(
      toolInput.content || toolInput.new_string || toolInput.patch || ""
    );
    const reason = checkWriteTargetAndContent(target, content);
    if (reason) {
      emitDeny(harness, reason);
      return 0;
    }
  }

  return 0;
}

try {
  process.exit(main());
} catch {
  // Fail open on unexpected runtime errors
  process.exit(0);
}
