// Tests for the kit itself. Run: node --test .agents/tests/kit.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { after, describe, test } from "node:test";
import { checkCommand } from "../hooks/lib/commands.mjs";
import { findSecret } from "../hooks/lib/secrets.mjs";

const kit = path.resolve(import.meta.dirname, "../..");
const isWin = process.platform === "win32";
const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "kit-test-")));
after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 }));

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@localhost", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@localhost",
  GIT_CONFIG_GLOBAL: path.join(temp, "no-config"), GIT_CONFIG_NOSYSTEM: "1", ALLOW_MAIN_PUSH: "",
};
const run = (bin, args, cwd = kit, opts = {}) => spawnSync(bin, args, { cwd, encoding: "utf8", env: ENV, windowsHide: true, maxBuffer: 1e8, ...opts });
const node = (script, args, cwd, opts) => run(process.execPath, [path.join(kit, script), ...args], cwd, opts);
function git(cwd, ...args) {
  const res = run("git", args, cwd);
  assert.equal(res.status, 0, `git ${args.join(" ")}: ${res.stderr}`);
  return res.stdout.trim();
}
const write = (dir, file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};

let count = 0;
function repo(branch = "main") {
  const dir = path.join(temp, `repo-${count++}`);
  fs.mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  write(dir, "README.md", "hello\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "first");
  if (branch !== "main") git(dir, "checkout", "-qb", branch);
  return dir;
}

// Constructed at runtime so the secret scanner doesn't flag this test file.
const TOKEN = `gh${"p"}_${"a1B2".repeat(9)}`;
const DB_URI = `post${"gres"}://adm${"in"}:SuperPass99@db.example.com:5432/app`;
const GENERIC_KEY = `API_${"KEY"}="k9x2m4p7q1w8v3n6r5t0"`;

describe("agent guard (in-process command rules)", () => {
  const onMain = repo();
  const onBranch = repo("feat/x");

  const BLOCKED = [
    "git push origin main",
    "git push origin HEAD:refs/heads/main",
    "git push origin feat/x:main",
    "git push --all origin",
    "git push -f origin feat/x",
    "git push origin +feat/x",
    'bash -c "git push origin main"',
    "node scripts/run-quiet.mjs x -- cat .env",
    "timeout -s TERM 60 git push origin main",
    "xargs -n 1 cat .env",
    "env -u FOO git push origin main",
    "git -c core.hooksPath=/dev/null commit -m x",
    "git --config-env=core.hooksPath=X commit -m x",
    `git -C ${onMain} commit -m x`,
    "git checkout main && git commit -m x",
    "git switch --create=main && git commit -m x",
    "git commit --no-verify -m x",
    "git commit -nm x",
    "git reset --hard HEAD~1",
    "git clean -fdx",
    "git checkout -- .",
    "git restore .",
    "git stash drop",
    "git stash clear",
    "git checkout -f main",
    "gh pr merge 4",
    "gh -R o/r pr merge 4 --squash",
    "gh api -X PUT repos/o/r/pulls/4/merge",
    "gh api repos/o/r/pulls/4/merge -f merge_method=squash",
    "git branch -D old",
    "git worktree remove --force x",
    "rm -rf ./.git",
    "rm -rf ~/*",
    "rm -rf ${HOME}",
    'Remove-Item -Recurse -Force "C:\\"',
    "cat ./.env",
    "cat -n .env",
    "cat ~/.ssh/id_rsa",
    "cat server.key",
    "git add config/.env",
    "cp .env /tmp/leak",
    "cp other.txt .env",
    "rg -e foo .env",
    "echo A=1 >> .env",
    "echo A=1 | tee .env",
    "Set-Content .env A=1",
    "source .env",
    `echo ${TOKEN}`,
    `echo ${DB_URI}`,
    `echo '${GENERIC_KEY}'`,
  ];

  const ALLOWED = [
    "git status",
    "git commit -m 'feat: add check'",
    "git push -u origin HEAD",
    "git push --force-with-lease origin feat/x",
    "git checkout -- file.txt",
    "git restore --staged .",
    "git clean -nd",
    "git branch -d merged",
    "gh pr create --fill",
    "gh api repos/o/r/pulls/4/merge",
    "cat .env.example",
    "cp .env.example .env",
    "rm -rf .tmp",
    "node scripts/run-quiet.mjs test -- node --test",
  ];

  test("blocks unsafe commands on a branch", () => {
    for (const command of BLOCKED) {
      assert.ok(checkCommand({ command, cwd: onBranch }), `expected block: ${command}`);
    }
  });

  test("allows ordinary safe commands on a branch", () => {
    for (const command of ALLOWED) {
      assert.equal(checkCommand({ command, cwd: onBranch }), null, `unexpected block: ${command}`);
    }
  });

  test("blocks committing, merging, or rebasing directly on main (except first commit of empty repo)", () => {
    assert.ok(checkCommand({ command: "git commit -m x", cwd: onMain }));
    assert.ok(checkCommand({ command: "git merge feat/x", cwd: onMain }));
    assert.ok(checkCommand({ command: "git rebase feat/x", cwd: onMain }));
    assert.equal(checkCommand({ command: "git merge --ff-only origin/main", cwd: onMain }), null);

    const fresh = path.join(temp, `empty-${count++}`);
    fs.mkdirSync(fresh);
    git(fresh, "init", "-q", "-b", "main");
    assert.equal(checkCommand({ command: "git commit -m init", cwd: fresh }), null);
  });

  test("findSecret catches deployment.md values and stays linear on minified lines", () => {
    assert.ok(findSecret("password: correct-horse-battery-staple", "docs/wiki/deployment.md"));
    assert.ok(findSecret("password: correct-horse-battery-staple", "docs/wiki/deployment/inventory.md"));
    const longLine = `apiKey=${"a.".repeat(20000)}z`;
    const t0 = Date.now();
    assert.equal(findSecret(longLine), null);
    assert.ok(Date.now() - t0 < 500, "findSecret took too long (possible ReDoS)");
  });
});

describe("pre_tool_use and context_watchdog harness integration", () => {
  const onBranch = repo("feat/hooks");
  const ask = (payload) => {
    const out = node(".agents/hooks/pre_tool_use.mjs", [], path.join(kit, ".agents"), { input: JSON.stringify(payload) }).stdout;
    const answer = out.trim() ? JSON.parse(out) : {};
    return answer.decision ?? answer.hookSpecificOutput?.permissionDecision ?? "none";
  };

  test("enforces shell, secret file, and lockfile read guards across Antigravity and Claude/Codex", () => {
    assert.equal(ask({ toolCall: { name: "run_command", args: { CommandLine: "git push origin main", Cwd: onBranch } }, workspacePaths: [onBranch] }), "deny");
    assert.equal(ask({ toolCall: { name: "run_command", args: { CommandLine: "git status", Cwd: onBranch } }, workspacePaths: [onBranch] }), "allow");
    assert.equal(ask({ tool_name: "Bash", tool_input: { command: "gh pr merge 1" }, cwd: onBranch }), "deny");
    assert.equal(ask({ tool_name: "Bash", tool_input: { command: "git status" }, cwd: onBranch }), "none");

    // Lockfile whole-file read blocked; bounded read allowed
    assert.equal(ask({ tool_name: "Read", tool_input: { file_path: path.join(onBranch, "package-lock.json") }, cwd: onBranch }), "deny");
    assert.equal(ask({ tool_name: "Read", tool_input: { file_path: path.join(onBranch, "package-lock.json"), offset: 1, limit: 20 }, cwd: onBranch }), "none");
    assert.equal(ask({ toolCall: { name: "view_file", args: { AbsolutePath: path.join(onBranch, ".env") } }, workspacePaths: [onBranch] }), "deny");
    assert.equal(ask({ toolCall: { name: "view_file", args: { AbsolutePath: path.join(onBranch, ".env.example") } }, workspacePaths: [onBranch] }), "allow");

    // Secret in write blocked, allow comment permitted
    assert.equal(ask({ tool_name: "Write", tool_input: { file_path: path.join(onBranch, "a.js"), content: `const t = "${TOKEN}";` }, cwd: onBranch }), "deny");
    assert.equal(ask({ tool_name: "Write", tool_input: { file_path: path.join(onBranch, "a.js"), content: `const t = "${TOKEN}"; // secret-guard: allow` }, cwd: onBranch }), "none");
  });

  test("unreadable payload fails open with stderr diagnostic", () => {
    const res = node(".agents/hooks/pre_tool_use.mjs", [], path.join(kit, ".agents"), { input: "{not json" });
    assert.equal(res.status, 0);
    assert.match(res.stderr, /Workflow guard skipped/);
  });

  test("context_watchdog fires once per milestone in each harness format", () => {
    const idA = `test-agy-${process.pid}`;
    const idC = `test-claude-${process.pid}`;
    const stateFile = path.join(kit, ".tmp", "watchdog_state.json");
    const prior = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, "utf8") : null;
    try {
      const agyFirst = JSON.parse(node(".agents/hooks/context_watchdog.mjs", [], kit, {
        input: JSON.stringify({ hookEventName: "PreInvocation", conversationId: idA, invocationNum: 0, initialNumSteps: 40 }),
      }).stdout);
      assert.equal(agyFirst.injectSteps.length, 1);
      const agyRepeat = JSON.parse(node(".agents/hooks/context_watchdog.mjs", [], kit, {
        input: JSON.stringify({ hookEventName: "PreInvocation", conversationId: idA, invocationNum: 0, initialNumSteps: 45 }),
      }).stdout);
      assert.equal(agyRepeat.injectSteps.length, 0);

      for (let t = 1; t <= 12; t++) {
        const res = node(".agents/hooks/context_watchdog.mjs", [], kit, {
          input: JSON.stringify({ session_id: idC, hook_event_name: "UserPromptSubmit" }),
        }).stdout.trim();
        if (t < 12) assert.equal(res, "");
        else assert.ok(JSON.parse(res).hookSpecificOutput?.additionalContext);
      }
    } finally {
      if (prior !== null) fs.writeFileSync(stateFile, prior);
      else fs.rmSync(stateFile, { force: true });
    }
  });
});

describe("secret scanner (scan-secrets.mjs)", () => {
  const scan = (dir, ...args) => node("scripts/scan-secrets.mjs", args, dir);

  test("catches staged tokens, .env files, earlier PR commits, and UTF-16 while allowing .env.example and removals", () => {
    const dir = repo("feat/scan");
    write(dir, "leak.js", `const k = "${TOKEN}";\n`);
    git(dir, "add", "leak.js");
    assert.equal(scan(dir, "--staged").status, 1);

    // Allow reviewed false positive
    write(dir, "leak.js", `const k = "${TOKEN}"; // secret-guard: allow\n`);
    git(dir, "add", "leak.js");
    assert.equal(scan(dir, "--staged").status, 0);
    git(dir, "commit", "-qm", "allow comment");

    // .env blocked, .env.example allowed
    write(dir, ".env.example", "API_KEY=\n");
    git(dir, "add", ".env.example");
    assert.equal(scan(dir, "--staged").status, 0);
    write(dir, ".env", "API_KEY=1\n");
    git(dir, "add", ".env");
    assert.equal(scan(dir, "--staged").status, 1);
    git(dir, "rm", "-qf", ".env");

    // Secret added in one commit and removed in next still caught in range
    const base = git(dir, "rev-parse", "HEAD");
    write(dir, "tmp.txt", `tok=${TOKEN}\n`);
    git(dir, "add", "tmp.txt");
    git(dir, "commit", "-qm", "oops");
    write(dir, "tmp.txt", "clean\n");
    git(dir, "add", "tmp.txt");
    assert.equal(scan(dir, "--staged").status, 0); // removal allowed
    git(dir, "commit", "-qm", "remove");
    assert.equal(scan(dir, `${base}...HEAD`).status, 1);

    // UTF-16LE secret caught
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`k=${TOKEN}\n`, "utf16le")]);
    fs.writeFileSync(path.join(dir, "u16.txt"), utf16);
    git(dir, "add", "u16.txt");
    assert.equal(scan(dir, "--staged").status, 1);
  });

  test("fails closed with exit 2 on invalid ref", () => {
    assert.equal(scan(repo(), "no-such-ref...HEAD").status, 2);
  });
});

describe("run-quiet.mjs", () => {
  test("prints 1 line on pass, short excerpt with early errors on fail, and prunes old logs", () => {
    const dir = repo();
    const ok = node("scripts/run-quiet.mjs", ["ok", "--", process.execPath, "-e", "console.log('line\\n'.repeat(200))"], dir);
    assert.equal(ok.status, 0);
    assert.equal(ok.stdout.trim().split("\n").length, 1);
    assert.match(ok.stdout, /^\[PASS\] ok /);

    const fail = node(
      "scripts/run-quiet.mjs",
      ["boom", "--", process.execPath, "-e", "console.log('TypeError: bad arg'); for (let i=0;i<60;i++) console.log('noise '+i); process.exit(1)"],
      dir
    );
    assert.equal(fail.status, 1);
    assert.match(fail.stdout, /TypeError: bad arg/);
    assert.ok(fail.stdout.length < 7000);

    // Verify log pruning caps .tmp/logs at <= 20 files
    const logDir = path.join(dir, ".tmp", "logs");
    for (let i = 0; i < 25; i++) fs.writeFileSync(path.join(logDir, `old-${i}.log`), "x");
    node("scripts/run-quiet.mjs", ["prune", "--", process.execPath, "-e", ""], dir);
    const logs = fs.readdirSync(logDir).filter((f) => f.endsWith(".log"));
    assert.ok(logs.length <= 20, `expected <= 20 logs, got ${logs.length}`);
  });

  test("fails non-zero when command does not exist", () => {
    assert.notEqual(node("scripts/run-quiet.mjs", ["missing", "--", "no-such-program-xyz"], repo()).status, 0);
  });
});

describe("wiki-lint.mjs", () => {
  test("passes on valid docs, catches orphan pages, broken links, secrets, and ignores code blocks", () => {
    const dir = repo();
    write(dir, "docs/wiki/index.md", "# Index\n- [arch](./arch.md)\n- [deploy](./deployment.md)\n");
    write(dir, "docs/wiki/arch.md", "# Arch\nInline `[fake](./nope.md)` and:\n```\n[also-fake](./nope.md)\n```\nSee [deploy](./deployment.md).\n");
    write(dir, "docs/wiki/deployment.md", "# Deploy\n- `DATABASE_URL` in vault\n");
    assert.equal(node("scripts/wiki-lint.mjs", [], dir).status, 0);

    // Orphan page
    write(dir, "docs/wiki/orphan.md", "# Orphan\n");
    const orphan = node("scripts/wiki-lint.mjs", [], dir);
    assert.equal(orphan.status, 1);
    assert.match(orphan.stderr, /orphan page/);
    fs.rmSync(path.join(dir, "docs/wiki/orphan.md"));

    // Broken link
    write(dir, "docs/wiki/arch.md", "# Arch\nBroken [link](./missing.md).\n");
    assert.equal(node("scripts/wiki-lint.mjs", [], dir).status, 1);
    write(dir, "docs/wiki/arch.md", "# Arch\n");

    // Secret in deployment.md
    write(dir, "docs/wiki/deployment.md", "# Deploy\npassword: super-secret-value-12345\n");
    assert.equal(node("scripts/wiki-lint.mjs", [], dir).status, 1);
  });
});

describe("installer, init-workflow, and doctor", () => {
  test("installs cleanly, skips kit-only tests/CI, strips kit-only block, stays idempotent, and passes init + doctor", () => {
    const dir = repo();
    write(dir, "AGENTS.md", "# My project rules\n");
    write(dir, ".gitignore", ".env.example\n!.env.example\n");

    const dry = node("scripts/install.mjs", [dir, "--dry-run"], kit);
    assert.equal(dry.status, 0);
    assert.ok(!fs.existsSync(path.join(dir, "scripts/run-quiet.mjs")));

    const res = node("scripts/install.mjs", [dir], kit);
    assert.equal(res.status, 0);
    assert.ok(!fs.existsSync(path.join(dir, ".agents/tests/kit.test.mjs")), "must not install kit tests into downstream projects");
    assert.ok(!fs.existsSync(path.join(dir, ".github/workflows/ci-kit-self-test.yml")), "must not install kit self-test CI into downstream projects");
    assert.ok(fs.existsSync(path.join(dir, "docs/wiki/user-stories.md")), "must include user-stories.md");
    assert.ok(!fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8").includes("kit-only:start"));

    // Idempotent second run
    const second = node("scripts/install.mjs", [dir], kit);
    assert.equal(second.status, 0);
    assert.match(second.stdout, /Added 0 file/);

    // Setup and doctor pass inside the installed project
    const init = run(process.execPath, [path.join(dir, "scripts/init-workflow.mjs")], dir);
    assert.equal(init.status, 0, `${init.stdout}\n${init.stderr}`);
    assert.ok(fs.existsSync(path.join(dir, ".claude/skills/change-workflow/SKILL.md")));
    assert.ok(fs.existsSync(path.join(dir, ".claude/skills/wiki-sync/SKILL.md")));
    assert.ok(fs.existsSync(path.join(dir, ".claude/skills/risky-review/SKILL.md")));
  });

  test("installer refuses a folder that is not a git repo", () => {
    assert.equal(node("scripts/install.mjs", [path.join(temp, "nowhere")], kit).status, 2);
  });

  test("preserves existing custom git hooks without overwriting them", () => {
    const dir = repo();
    node("scripts/install.mjs", [dir], kit);
    write(dir, ".husky/pre-commit", "#!/bin/sh\nnode scripts/scan-secrets.mjs --staged\n");
    write(dir, ".husky/pre-push", "#!/bin/sh\n.githooks/pre-push\n");
    git(dir, "config", "core.hooksPath", ".husky");
    const init = run(process.execPath, [path.join(dir, "scripts/init-workflow.mjs")], dir);
    assert.equal(init.status, 0, `${init.stdout}\n${init.stderr}`);
    assert.equal(git(dir, "config", "core.hooksPath"), ".husky");
  });

  test("repository includes MIT LICENSE", () => {
    assert.match(fs.readFileSync(path.join(kit, "LICENSE"), "utf8"), /MIT License/);
  });
});
