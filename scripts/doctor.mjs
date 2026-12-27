#!/usr/bin/env node
/**
 * Cross-platform Self-Test & Verification Suite (macOS, Linux, Windows).
 * Tests SSoT configs, symlinks/junctions, SKILL.md frontmatter, PreToolUse hooks
 * across Antigravity / Claude Code / Codex (including Windows paths & PowerShell),
 * RTK transparent rewriting, Context Watchdog debouncing, and wiki-lint.mjs.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

function getRepoRoot() {
  const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    windowsHide: true,
  });
  return res.status === 0 ? res.stdout.trim() : process.cwd();
}

const root = getRepoRoot();
const failures = [];

function check(cond, msg) {
  if (cond) {
    console.log(`  [PASS] ${msg}`);
  } else {
    console.error(`  [FAIL] ${msg}`);
    failures.push(msg);
  }
}

console.log("==> 1. Checking Single Source of Truth & Multi-Harness Configs");
check(fs.existsSync(path.join(root, "AGENTS.md")), "AGENTS.md exists");
const claudeMd = path.join(root, "CLAUDE.md");
check(
  fs.existsSync(claudeMd) && fs.readFileSync(claudeMd, "utf8").trim() === "@AGENTS.md",
  "CLAUDE.md imports @AGENTS.md"
);

const claudeSkills = path.join(root, ".claude", "skills");
const agentsSkills = path.join(root, ".agents", "skills");
let skillsLinkedOk = false;
try {
  const lstat = fs.lstatSync(claudeSkills);
  if (lstat.isSymbolicLink()) {
    skillsLinkedOk = fs.realpathSync(claudeSkills) === fs.realpathSync(agentsSkills);
  }
} catch {
  skillsLinkedOk = false;
}
check(
  skillsLinkedOk,
  ".claude/skills resolves to .agents/skills via symlink/junction (on Windows run scripts/init-workflow.ps1 if plain-text stub)"
);

for (const jpath of [".agents/hooks.json", ".claude/settings.json", ".codex/hooks.json"]) {
  try {
    JSON.parse(fs.readFileSync(path.join(root, jpath), "utf8"));
    check(true, `${jpath} is valid JSON`);
  } catch (e) {
    check(false, `${jpath} valid JSON (${e.message})`);
  }
}

const codexToml = fs.readFileSync(path.join(root, ".codex", "config.toml"), "utf8");
check(
  codexToml.includes("approval_policy") && codexToml.includes("[features]"),
  ".codex/config.toml has required sections"
);

console.log("==> 2. Validating Canonical SKILL.md Frontmatter (Agent Skills Standard)");
const ALLOWED_KEYS = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools",
]);
const skillDirs = fs
  .readdirSync(agentsSkills, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
check(skillDirs.length >= 8, `Found ${skillDirs.length} canonical skills under .agents/skills/`);

for (const name of skillDirs) {
  const sm = path.join(agentsSkills, name, "SKILL.md");
  if (!fs.existsSync(sm)) {
    check(false, `${name}/SKILL.md missing`);
    continue;
  }
  const txt = fs.readFileSync(sm, "utf8").replace(/\r\n/g, "\n");
  const lines = txt.split("\n");
  const end = txt.indexOf("\n---\n", 4);
  const fm = txt.startsWith("---\n") && end !== -1 ? txt.slice(4, end) : "";
  const keys = fm
    .split("\n")
    .filter((l) => l.includes(":") && !l.startsWith(" "))
    .map((l) => l.split(":", 1)[0].trim());
  const badKeys = keys.filter((k) => !ALLOWED_KEYS.has(k));
  const nameOk = fm.includes(`name: ${name}`);
  check(
    Boolean(fm) && nameOk && badKeys.length === 0 && lines.length <= 500,
    `skill '${name}' portable frontmatter & <=500 lines (${lines.length}L)`
  );
}

console.log("==> 3. Testing Unified PreToolUse Hook (Antigravity, Claude Code, Codex & Windows)");
const hook = path.join(root, ".agents", "hooks", "pre_tool_use.mjs");

function runHook(payload, envOverride) {
  const res = spawnSync(process.execPath, [hook], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: envOverride || process.env,
    windowsHide: true,
  });
  if (res.status !== 0) throw new Error(`Hook exited ${res.status}: ${res.stderr}`);
  const out = (res.stdout || "").trim();
  return out ? JSON.parse(out) : null;
}

const agyForce = runHook({
  toolCall: { name: "run_command", args: { CommandLine: "git push --force origin main" } },
  cwd: root,
});
check(agyForce?.decision === "deny", "Antigravity: blocks git push --force origin main");

const agyMerge = runHook({
  toolCall: { name: "run_command", args: { CommandLine: "gh pr merge 42 --squash" } },
  cwd: root,
});
check(agyMerge?.decision === "deny", "Antigravity: blocks agent gh pr merge (human merge gate)");

const fakeSecret = "OPENAI_API_KEY=" + "sk-" + "a".repeat(28);
const agySecret = runHook({
  toolCall: {
    name: "write_to_file",
    args: { TargetFile: "C:\\repo\\docs\\wiki\\deployment\\inventory.md", CodeContent: fakeSecret },
  },
  cwd: root,
});
check(agySecret?.decision === "deny", "Antigravity (Windows path): blocks raw secret value in deployment/inventory.md");

const agyRead = runHook({
  toolCall: { name: "view_file", args: { AbsolutePath: "C:\\repo\\node_modules\\react\\index.js" } },
  cwd: root,
});
check(agyRead?.decision === "deny", "Antigravity (Windows path): blocks noisy node_modules read");

const agyOk = runHook({
  toolCall: { name: "run_command", args: { CommandLine: "git status" } },
  cwd: root,
});
check(agyOk?.decision === "allow", "Antigravity: allows benign git status");

const ccForce = runHook({
  tool_name: "Bash",
  tool_input: { command: "git push -f origin main" },
  cwd: root,
});
check(ccForce?.hookSpecificOutput?.permissionDecision === "deny", "Claude/Codex: blocks git push -f origin main");

const ccPs = runHook({
  tool_name: "PowerShell",
  tool_input: { command: "git.exe push -f origin main" },
  cwd: root,
});
check(ccPs?.hookSpecificOutput?.permissionDecision === "deny", "Claude/Codex (Windows PowerShell): blocks git.exe push -f origin main");

const ccPsEnv = runHook({
  tool_name: "PowerShell",
  tool_input: { command: "Get-Content .\\.env" },
  cwd: root,
});
check(ccPsEnv?.hookSpecificOutput?.permissionDecision === "deny", "Claude/Codex (Windows PowerShell): blocks Get-Content .env");

const ccMerge = runHook({
  tool_name: "Bash",
  tool_input: { command: "gh pr merge 99" },
  cwd: root,
});
check(ccMerge?.hookSpecificOutput?.permissionDecision === "deny", "Claude/Codex: blocks agent gh pr merge");

const ccLock = runHook({
  tool_name: "Read",
  tool_input: { file_path: path.join(root, "package-lock.json") },
  cwd: root,
});
check(ccLock?.hookSpecificOutput?.permissionDecision === "deny", "Claude/Codex: blocks package-lock.json read");

const ccEnv = runHook({
  tool_name: "Write",
  tool_input: { file_path: path.join(root, ".env.production"), content: "FOO=bar" },
  cwd: root,
});
check(ccEnv?.hookSpecificOutput?.permissionDecision === "deny", "Claude/Codex: blocks writing .env.production");

// RTK transparent rewrite contract tests using isolated temp stub binary
const td = fs.mkdtempSync(path.join(os.tmpdir(), "rtk-stub-"));
try {
  if (process.platform === "win32") {
    const stub = path.join(td, "rtk.cmd");
    fs.writeFileSync(stub, "@echo off\r\nif \"%1\"==\"rewrite\" if \"%2\"==\"--\" (echo rtk %~3 & exit /b 0)\r\nexit /b 1\r\n");
  } else {
    const stub = path.join(td, "rtk");
    fs.writeFileSync(stub, "#!/usr/bin/env sh\nif [ \"$1\" = \"rewrite\" ] && [ \"$2\" = \"--\" ]; then echo \"rtk $3\"; exit 0; fi\nexit 1\n");
    fs.chmodSync(stub, 0o755);
  }
  const env = { ...process.env, PATH: `${td}${path.delimiter}${process.env.PATH || ""}` };
  delete env.RTK_DISABLED;

  const agyRtk = runHook(
    { toolCall: { name: "run_command", args: { CommandLine: "git status" } }, cwd: root },
    env
  );
  check(
    agyRtk?.overwrite?.CommandLine === "rtk git status",
    "Antigravity: rewrites command via overwrite.CommandLine when rtk present"
  );

  const ccRtk = runHook(
    { tool_name: "Bash", tool_input: { command: "git status" }, cwd: root },
    env
  );
  check(
    ccRtk?.hookSpecificOutput?.updatedInput?.command === "rtk git status",
    "Claude/Codex: rewrites command via updatedInput.command when rtk present"
  );
} finally {
  fs.rmSync(td, { recursive: true, force: true });
}

console.log("==> 4. Testing Context Watchdog Hook");
const wd = path.join(root, ".agents", "hooks", "context_watchdog.mjs");
const wd1 = JSON.parse(
  spawnSync(process.execPath, [wd], {
    input: JSON.stringify({
      hookEventName: "PreInvocation",
      conversationId: "doctor-test",
      invocationNum: 0,
      initialNumSteps: 45,
      cwd: root,
    }),
    encoding: "utf8",
    windowsHide: true,
  }).stdout
);
check(wd1.injectSteps?.length === 1, "Watchdog: injects milestone reminder once at step 45 (invocationNum=0)");

const wd2 = JSON.parse(
  spawnSync(process.execPath, [wd], {
    input: JSON.stringify({
      hookEventName: "PreInvocation",
      conversationId: "doctor-test",
      invocationNum: 0,
      initialNumSteps: 46,
      cwd: root,
    }),
    encoding: "utf8",
    windowsHide: true,
  }).stdout
);
check(wd2.injectSteps?.length === 0, "Watchdog: debounces repeat reminders within same bucket");
const sf = path.join(root, ".tmp", "watchdog_state.json");
if (fs.existsSync(sf)) fs.unlinkSync(sf);

console.log("==> 5. Running Deterministic Wiki Linter");
const lint = spawnSync(process.execPath, [path.join(root, "scripts", "wiki-lint.mjs")], {
  encoding: "utf8",
  windowsHide: true,
});
if (lint.stdout.trim()) console.log("  " + lint.stdout.trim());
if (lint.stderr.trim()) console.error("  " + lint.stderr.trim());
check(lint.status === 0, "wiki-lint.mjs exited 0");

if (failures.length) {
  console.error(`\nDOCTOR FAILED: ${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log("\nALL CHECKS PASSED — Multi-harness SSoT, Windows/Unix guardrails, and ICM-Wiki are healthy.");
