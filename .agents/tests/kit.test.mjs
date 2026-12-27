// Tests for the kit itself. Run: node --test .agents/tests/kit.test.mjs
// Commands in the guard tests are text sent to the guard. None of them runs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { after, describe, test } from "node:test";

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

// Made at run time so the secret check doesn't flag this file.
const TOKEN = `gh${"p"}_${"a1B2".repeat(9)}`;
const WHSEC = `wh${"sec"}_${"a1b2c3d4".repeat(4)}`;
const NPM_TOK = `np${"m"}_${"a1B2c3D4e5".repeat(4)}`;
const HF_TOK = `h${"f"}_${"aBcDeFgH".repeat(4)}`;
const DB_URI = `post${"gres"}://adm${"in"}:SuperPass99@db.example.com:5432/app`;

describe("agent guard", () => {
  const onMain = repo();
  const onBranch = repo("feat/x");
  git(onMain, "worktree", "add", "-qb", "feat/w", path.join(onMain, ".worktrees", "feat-w"));

  const ask = (payload) => {
    const out = node(".agents/hooks/pre_tool_use.mjs", [], path.join(kit, ".agents"), { input: JSON.stringify(payload) }).stdout;
    const answer = out.trim() ? JSON.parse(out) : {};
    return answer.decision ?? answer.hookSpecificOutput?.permissionDecision ?? "none";
  };
  const HARNESSES = {
    antigravity: { shell: (c, cwd) => ({ toolCall: { name: "run_command", args: { CommandLine: c, Cwd: cwd } }, workspacePaths: [temp] }), ok: "allow" },
    "claude and codex": { shell: (c, cwd) => ({ tool_name: "Bash", tool_input: { command: c }, cwd }), ok: "none" },
  };

  const BLOCKED = [
    "git push origin main", "git push origin HEAD:refs/heads/main", "git push origin feat/x:main", "git push origin :main", "git push --all origin",
    "git push --repo origin main", "git push --repo=origin main",
    "git push -f origin feat/x", "git push origin +feat/x", "git -c a=b push origin main", "(git push origin main)", "true | git push origin main",
    'bash -c "git push origin main"', "if true; then git push origin main; fi", "C:\\Git\\git.exe push origin main",
    'echo "foo\\\\" && git push origin main', "echo `git push origin main`",
    "git -c core.hooksPath=/dev/null commit -m x", "git -ccore.hooksPath=/dev/null commit -m x", "git --config-env=core.hooksPath=X commit -m x", `git -C${onMain} commit -m x`,
    "git checkout main && git commit -m x", "git checkout -t origin/main && git commit -m x", "git commit --no-verify -m x", "git commit -nm x", "git commit -anm x", "git reset --hard HEAD~1",
    "gh pr merge 4", "gh -R o/r pr merge 4 --squash", "gh pr -R o/r merge 4 --squash", "gh api -X PUT repos/o/r/pulls/4/merge",
    "ALLOW_AGENT_MERGE=1 gh pr merge 4",
    "git branch -D old", "git branch --delete --force old", "git worktree remove --force x", "rm -rf ./.git", "Remove-Item -Recurse .git",
    "cat ./.env", 'cat ".env.local"', "cat server.key", "cat private.pem", "Get-Content .\\.env", "git add config/.env", "cat > .env <<'E'\nA=1\nE",
    `echo ${TOKEN}`, `echo ${DB_URI}`, `echo ${WHSEC}`, `echo ${NPM_TOK}`, `echo ${HF_TOK}`,
  ];
  const ALLOWED_ON_BRANCH = [
    "git status", "git commit -m 'never run git push origin main'", "git push -u origin HEAD", "git push --force-with-lease", "git push origin feat/main",
    "git push --repo=origin feat/x",
    "echo 'http://localhost:3000?email=alice@example.com'", "echo 'ws://localhost:8080#user@domain.com'",
    "cat > notes.md <<'E'\ngit push origin main\nE", "rg '\\.env' src", "cat .env.example", "rm -rf node_modules", "gh pr create --fill",
  ];
  const BLOCKED_ON_MAIN = [
    "git commit -m x", "ALLOW_MAIN_COMMIT=1 git commit -m x", "git push", "git merge feat/x", "ALLOW_AGENT_MERGE=1 git merge feat/x", "git reset --hard HEAD~1",
  ];
  const ALLOWED_ON_MAIN = [
    "git merge --ff-only origin/main", "git merge-base a b", "git log --grep merge", "git switch -c feat/new && git commit -m x",
    "git switch -t origin/feat/new && git commit -m x",
    'cd .worktrees/feat-w && git commit -m "feat: x"', "git -C .worktrees/feat-w commit -m x", "cd .worktrees/feat-w && git push -u origin HEAD",
  ];

  for (const [name, h] of Object.entries(HARNESSES)) {
    test(`${name}: commands`, () => {
      for (const c of BLOCKED) assert.equal(ask(h.shell(c, onBranch)), "deny", c);
      for (const c of ALLOWED_ON_BRANCH) assert.equal(ask(h.shell(c, onBranch)), h.ok, c);
      for (const c of BLOCKED_ON_MAIN) assert.equal(ask(h.shell(c, onMain)), "deny", c);
      for (const c of ALLOWED_ON_MAIN) assert.equal(ask(h.shell(c, onMain)), h.ok, c);
    });
  }

  test("git checkout - returning to main blocks follow-up commit", () => {
    const dir = repo("main");
    git(dir, "checkout", "-qb", "feat/temp");
    assert.equal(ask(HARNESSES["claude and codex"].shell("git checkout - && git commit -m x", dir)), "deny");
  });

  test("Antigravity multi-workspace prefers payload.cwd over workspacePaths[0]", () => {
    const res = ask({
      toolCall: { name: "run_command", args: { CommandLine: "git commit -m x" } },
      workspacePaths: [onBranch, onMain],
      cwd: onMain,
    });
    assert.equal(res, "deny");
  });

  test("a new repository's first commit may go on main", () => {
    const dir = path.join(temp, "empty");
    fs.mkdirSync(dir);
    git(dir, "init", "-q", "-b", "main");
    assert.equal(ask(HARNESSES.antigravity.shell("git commit -m first", dir)), "allow");
  });

  test("file tools", () => {
    const agy = (name, args) => ask({ toolCall: { name, args }, workspacePaths: [onBranch] });
    const other = (tool_name, tool_input) => ask({ tool_name, tool_input, cwd: onBranch });
    assert.equal(agy("write_to_file", { TargetFile: "C:\\p\\.env", CodeContent: "A=1" }), "deny");
    assert.equal(agy("write_to_file", { TargetFile: "/p/.env.example", CodeContent: "A=" }), "allow");
    assert.equal(agy("write_to_file", { TargetFile: "/p/cfg.ts", CodeContent: DB_URI }), "deny");
    assert.equal(agy("multi_replace_file_content", { TargetFile: "/p/a.js", ReplacementChunks: [{ ReplacementContent: TOKEN }] }), "deny");
    assert.equal(agy("replace_file_content", { TargetFile: "/p/a.js", TargetContent: TOKEN, ReplacementContent: "" }), "allow", "removing a secret");
    assert.equal(agy("view_file", { AbsolutePath: "/p/.env" }), "deny");
    assert.equal(agy("view_file", { AbsolutePath: "/p/server.key" }), "deny");
    assert.equal(agy("view_file", { AbsolutePath: "/p/private.pem" }), "deny");
    assert.equal(agy("view_file", { AbsolutePath: "/p/.env.local/secret.txt" }), "deny");
    assert.equal(agy("view_file", { AbsolutePath: "C:\\p\\node_modules\\a\\index.js" }), "deny");
    assert.equal(agy("view_file", { AbsolutePath: "/p/package-lock.json", StartLine: 1, EndLine: 40 }), "allow", "a line range");
    assert.equal(agy("view_file", { AbsolutePath: path.join(onBranch, "src/build/compiler.ts") }), "allow", "source under build/");
    assert.equal(other("MultiEdit", { file_path: "a.js", edits: [{ old_string: "a", new_string: TOKEN }] }), "deny");
    assert.equal(other("NotebookEdit", { notebook_path: "nb.ipynb", new_source: WHSEC }), "deny");
    assert.equal(other("apply_patch", { command: "*** Begin Patch\n*** Add File: .env\n+A=1\n*** End Patch" }), "deny");
    assert.equal(other("apply_patch", { command: `*** Begin Patch\n*** Update File: a.js\n-${TOKEN}\n+x\n*** End Patch` }), "none", "removing a secret");

    const claudeSettings = JSON.parse(fs.readFileSync(path.join(kit, ".claude/settings.json"), "utf8"));
    assert.ok(!claudeSettings.permissions.deny.includes("Read(./.env.*)"), "must not block .env.example");
    assert.ok(new RegExp(`^(?:${claudeSettings.hooks.PreToolUse[0].matcher})$`).test("NotebookEdit"));
  });

  test("an unreadable payload is reported, not hidden", () => {
    const res = node(".agents/hooks/pre_tool_use.mjs", [], kit, { input: "not json" });
    assert.equal(res.status, 0);
    assert.match(res.stderr, /guard skipped/);
  });
});

test("context reminder: once per milestone, in each tool's format", () => {
  const dir = path.join(temp, "watchdog");
  fs.cpSync(path.join(kit, ".agents", "hooks"), path.join(dir, ".agents", "hooks"), { recursive: true });
  const send = (payload) => run(process.execPath, [path.join(dir, ".agents/hooks/context_watchdog.mjs")], dir, { input: JSON.stringify(payload) }).stdout;
  const agy = (steps, invocationNum = 0) => JSON.parse(send({ conversationId: "a", workspacePaths: [dir], invocationNum, initialNumSteps: steps })).injectSteps.length;
  assert.deepEqual([agy(10), agy(45, 3), agy(45), agy(50), agy(81)], [0, 0, 1, 0, 1]);
  const turns = Array.from({ length: 13 }, () => send({ session_id: "c", hook_event_name: "UserPromptSubmit" }));
  assert.deepEqual(turns.map(Boolean).indexOf(true), 11);
  assert.equal(turns.filter(Boolean).length, 1);
  assert.equal(JSON.parse(turns[11]).hookSpecificOutput.hookEventName, "UserPromptSubmit");
});

describe("secret check", () => {
  const scan = (dir, ...args) => node("scripts/scan-secrets.mjs", args.length ? args : ["--staged"], dir);

  test("finds a token in a large change, with its file and line", () => {
    const dir = repo();
    write(dir, "big.txt", `${TOKEN}\n${"x".repeat(80)}\n`.concat(`${"y".repeat(80)}\n`.repeat(40000)));
    git(dir, "add", ".");
    const res = scan(dir);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /big\.txt:1: .*GitHub token/);
    assert.ok(!res.stderr.includes(TOKEN), "the secret itself isn't printed");
  });
  test("finds a renamed .env file, and allows .env.example", () => {
    const dir = repo();
    write(dir, ".env.example", "KEY=\nOTHER=\nTHIRD=\n");
    git(dir, "add", ".");
    assert.equal(scan(dir).status, 0);
    git(dir, "commit", "-qm", "example");
    git(dir, "mv", ".env.example", ".env");
    assert.equal(scan(dir).status, 1);
  });
  test("allows removing a token", () => {
    const dir = repo();
    write(dir, "a.txt", TOKEN);
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "leak");
    write(dir, "a.txt", "clean");
    git(dir, "add", ".");
    assert.equal(scan(dir).status, 0);
    assert.equal(scan(dir, "HEAD~1", "HEAD").status, 1, "but the range that added it fails");
  });
  test("catches a token added in an earlier PR commit and later removed", () => {
    const dir = repo("main");
    git(dir, "checkout", "-qb", "feat/leak");
    write(dir, "a.txt", `${DB_URI}\n${WHSEC}\n${NPM_TOK}\n${HF_TOK}\n`);
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "add secrets");
    write(dir, "a.txt", "clean\n");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "remove secrets");
    const res = scan(dir, "main...HEAD");
    assert.equal(res.status, 1);
    assert.match(res.stderr, /connection string/);
    assert.match(res.stderr, /Stripe webhook secret/);
    assert.match(res.stderr, /npm token/);
    assert.match(res.stderr, /HuggingFace token/);
  });
  test("hunk parser resists added lines starting with +++ or @@", () => {
    const dir = repo("feat/hunk");
    write(dir, "tricky.txt", `+++ fake/file.txt\n@@ -1,2 +1,2 @@\n${TOKEN}\n`);
    git(dir, "add", ".");
    const res = scan(dir);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /tricky\.txt:3:/);
  });
  test("fails when it can't read the change", () => assert.equal(scan(repo(), "no-such-ref...HEAD").status, 2));
});

describe("run-quiet", () => {
  const quiet = (code) => node("scripts/run-quiet.mjs", ["t", "--", process.execPath, "-e", code], repo());

  test("a pass is one line", () => {
    const res = quiet("for (let i = 0; i < 1e5; i++) console.log('line', i)");
    assert.equal(res.status, 0);
    assert.match(res.stdout, /^\[PASS\] t \(\d+s\) log: \S+\n$/);
  });
  test("a killed command fails", { skip: isWin && "Windows has no signals" }, () => {
    const res = quiet("process.kill(process.pid, 'SIGKILL')");
    assert.equal(res.status, 137);
    assert.match(res.stdout, /^\[FAIL\].*SIGKILL/);
  });
  test("a missing command fails", () => assert.notEqual(node("scripts/run-quiet.mjs", ["t", "--", "no-such-program-xyz"], repo()).status, 0));
  test("a failure shows early errors (FAILED, Error:, TypeError:, error[E...]:) and stays short", () => {
    const res = quiet([
      "console.log('FAILED test_refund');",
      "console.log('Error: expected 1 to equal 2');",
      "console.log('TypeError: cannot read properties of undefined');",
      "console.log('error[E0308]: mismatched types');",
      "console.log('error: could not compile app');",
      "for (let i = 0; i < 99; i++) console.error('w'.repeat(5000));",
      "process.exit(3);",
    ].join(" "));
    assert.equal(res.status, 3);
    for (const pat of [/FAILED test_refund/, /Error: expected 1/, /TypeError: cannot read/, /error\[E0308\]:/, /error: could not compile/]) {
      assert.match(res.stdout, pat);
    }
    assert.ok(res.stdout.length < 8000, `${res.stdout.length} characters`);
  });
  test("arguments with spaces and quotes arrive intact", () => {
    const dir = repo();
    write(dir, "args.js", "require('fs').writeFileSync('out.json', JSON.stringify(process.argv.slice(2)))");
    node("scripts/run-quiet.mjs", ["t", "--", process.execPath, "args.js", "a b", 'say "hi"', "x&y"], dir);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")), ["a b", 'say "hi"', "x&y"]);
  });
});

/** A `gh` that answers from environment variables. Windows can't start a script as `gh`, so those tests run elsewhere. */
function fakeGh() {
  const bin = path.join(temp, "bin");
  write(bin, "gh", `#!${process.execPath}
const fs = require("fs"), args = process.argv.slice(2), e = process.env;
if (args[0] === "pr") { if (!e.PR) process.exit(1); console.log(e.PR); }
else if (args[1] === "repos/{owner}/{repo}") { if (e.FAIL_API) { console.error("HTTP 403"); process.exit(1); } console.log('{"full_name":"o/r","default_branch":"main"}'); }
else if (args.includes("PUT")) fs.writeFileSync(e.SENT, fs.readFileSync(0));
else console.log(e.LIVE || "{}");
`);
  fs.chmodSync(path.join(bin, "gh"), 0o755);
  return { ...ENV, PATH: `${bin}${path.delimiter}${ENV.PATH}` };
}

describe("worktree", { skip: isWin && "needs a stand-in for gh" }, () => {
  const env = isWin ? ENV : fakeGh();
  function project() {
    const dir = repo();
    const origin = `${dir}.git`;
    git(temp, "clone", "-q", "--bare", dir, origin);
    git(dir, "remote", "add", "origin", origin);
    write(dir, ".gitignore", ".env\n.env.*\n*.key\n*.pem\nnode_modules/\n.venv/\nout/\n.worktrees/\n");
    fs.cpSync(path.join(kit, ".agents", "skills"), path.join(dir, ".agents", "skills"), { recursive: true });
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "setup");
    git(dir, "push", "-q", "origin", "main");
    return { dir, origin };
  }
  const wt = (dir, args, extra = {}) => node("scripts/worktree.mjs", args, dir, { env: { ...env, ...extra } });
  /** Makes a branch with one pushed commit and a pull request number 7. */
  function branch({ dir, origin }, name) {
    const res = wt(dir, ["new", name]);
    assert.equal(res.status, 0, res.stderr);
    const folder = path.join(dir, ".worktrees", name.replace("/", "-"));
    write(folder, "work.txt", "work\n");
    git(folder, "add", ".");
    git(folder, "commit", "-qm", "work");
    git(folder, "push", "-q", "origin", "HEAD");
    git(origin, "update-ref", "refs/pull/7/head", name);
    return folder;
  }
  const MERGED = { PR: '{"state":"MERGED","number":7}' };

  test("branches with the same slug get their own folders", () => {
    const p = project();
    assert.notEqual(branch(p, "feat/login"), branch(p, "fix/login"));
  });
  test("removes a merged branch, and leaves the main folder's branch alone", () => {
    const p = project();
    const folder = branch(p, "feat/a");
    write(folder, "out/bundle.js", "build output");
    git(p.dir, "checkout", "-qb", "my-work");
    const res = wt(p.dir, ["cleanup", "feat/a"], MERGED);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(!fs.existsSync(folder));
    assert.equal(git(p.dir, "branch", "--list", "feat/a"), "");
    assert.equal(git(p.origin, "branch", "--list", "feat/a"), "");
    assert.equal(git(p.dir, "branch", "--show-current"), "my-work");
  });
  test("stops and lists unsaved files, local .env/.key/.pem secrets and extra commits", () => {
    const p = project();
    const folder = branch(p, "feat/b");
    write(folder, "extra.txt", "x");
    git(folder, "add", ".");
    git(folder, "commit", "-qm", "late fix");
    write(folder, "notes/draft.md", "x");
    write(folder, ".env", "A=1");
    write(folder, "dev.key", "secret-key");
    write(folder, "out/DEV.KEY", "upper-secret-key");
    write(folder, ".env.local/secret.txt", "B=2");
    const res = wt(p.dir, ["cleanup", "feat/b"], MERGED);
    assert.equal(res.status, 1);
    for (const lost of [/STOPPED: nothing was deleted/, /notes\/draft\.md/, /!! \.env/, /!! dev\.key/, /!! out\/DEV\.KEY/, /!! \.env\.local\/secret\.txt/, /late fix/]) {
      assert.match(res.stderr, lost);
    }
    assert.ok(fs.existsSync(path.join(folder, "out/DEV.KEY")));
    assert.notEqual(git(p.dir, "branch", "--list", "feat/b"), "");
  });
  test("cleans up a worktree with large node_modules and .venv/*.pem without ENOBUFS or false blocks", () => {
    const p = project();
    const folder = branch(p, "feat/nm");
    const nm = path.join(folder, "node_modules/@acme/typical-package-name/dist/esm");
    fs.mkdirSync(nm, { recursive: true });
    for (let i = 0; i < 18000; i++) fs.writeFileSync(path.join(nm, `m_${i}.js`), "");
    write(folder, "node_modules/@acme/pkg/fixture.pem", "fixture-cert");
    write(folder, ".venv/lib/python3.12/site-packages/certifi/cacert.pem", "ca-bundle");
    const res = wt(p.dir, ["cleanup", "feat/nm"], MERGED);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stderr.length < 500);
    assert.ok(!fs.existsSync(folder));
  });
  test("refuses cleanup when invoked from inside the worktree being deleted", () => {
    const p = project();
    const folder = branch(p, "feat/cwd");
    const res = wt(folder, ["cleanup", "feat/cwd"], MERGED);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /current folder is inside/);
    assert.ok(fs.existsSync(folder));
  });
  test("stops when the pull request isn't merged, or gh gives no answer", () => {
    const p = project();
    const folder = branch(p, "feat/c");
    assert.equal(wt(p.dir, ["cleanup", "feat/c"], { PR: '{"state":"OPEN","number":7}' }).status, 1);
    assert.equal(wt(p.dir, ["cleanup", "feat/c"]).status, 1);
    assert.ok(fs.existsSync(folder));
  });
  test("--force-abandon says what it discards and keeps the copy on GitHub", () => {
    const p = project();
    const folder = branch(p, "feat/d");
    write(folder, "draft.md", "x");
    const res = wt(p.dir, ["cleanup", "feat/d", "--force-abandon"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stderr, /draft\.md/);
    assert.ok(!fs.existsSync(folder));
    assert.notEqual(git(p.origin, "branch", "--list", "feat/d"), "");
  });
  test("says when origin can't be reached", () => {
    const p = project();
    git(p.dir, "remote", "set-url", "origin", path.join(temp, "gone.git"));
    assert.match(wt(p.dir, ["new", "feat/e"]).stderr, /couldn't reach origin/);
  });
});

describe("GitHub protection", () => {
  test("requires the checks that CI really creates", async () => {
    const { REQUIRED_CHECKS } = await import("../../scripts/protect-main.mjs");
    const ci = fs.readFileSync(path.join(kit, ".github/workflows/ci-guardrails.yml"), "utf8");
    const [, name] = /^    name: (.+)$/m.exec(ci);
    const systems = /os: \[(.+)\]/.exec(ci)[1].split(", ");
    assert.deepEqual(REQUIRED_CHECKS, systems.map((os) => name.replace("${{ matrix.os }}", os)));
  });
  test("sends real JSON types, and only reports success after reading it back", { skip: isWin && "needs a stand-in for gh" }, () => {
    const sent = path.join(temp, "sent.json");
    const live = { required_pull_request_reviews: {}, enforce_admins: { enabled: true }, required_status_checks: { contexts: ["workflow-guardrails (ubuntu-latest)", "workflow-guardrails (windows-latest)"] } };
    const go = (LIVE) => node("scripts/protect-main.mjs", [], kit, { env: { ...fakeGh(), SENT: sent, LIVE: JSON.stringify(LIVE) } });
    assert.equal(go(live).status, 0);
    const body = JSON.parse(fs.readFileSync(sent, "utf8"));
    assert.equal(body.enforce_admins, true);
    assert.equal(body.restrictions, null);
    assert.ok(Array.isArray(body.required_status_checks.contexts));
    assert.equal(go({}).status, 1);
  });
});

describe("installer", () => {
  const install = (dir, ...args) => node("scripts/install.mjs", [dir, ...args], kit);

  test("adds and merges without replacing anything, preserves gitignore negations, strips kit-only notes, and can run twice", () => {
    const dir = repo();
    const mine = {
      "README.md": "my readme\n", "AGENTS.md": "# My rules\n", "CLAUDE.md": "Be kind.\n", ".gitignore": "!dist/public.js\nsecret-stuff/\n",
      ".claude/settings.json": JSON.stringify({ model: "opus", permissions: { allow: ["Bash(ls)"], deny: ["Read(./x)"] } }),
      ".claude/skills/mine/SKILL.md": "---\nname: mine\n---\n", ".githooks/pre-commit": "#!/bin/sh\necho mine\n", "docs/wiki/index.md": "my index\n",
    };
    for (const [file, text] of Object.entries(mine)) write(dir, file, text);

    assert.equal(install(dir, "--dry-run").status, 0);
    assert.ok(!fs.existsSync(path.join(dir, "scripts")), "a dry run changes nothing");

    const res = install(dir);
    assert.equal(res.status, 0, res.stderr);
    const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
    for (const f of ["README.md", ".claude/skills/mine/SKILL.md", ".githooks/pre-commit", "docs/wiki/index.md"]) assert.equal(read(f), mine[f], f);
    for (const f of ["AGENTS.md", "CLAUDE.md", ".gitignore"]) assert.ok(read(f).startsWith(mine[f].trimEnd()), f);
    assert.match(read("AGENTS.md"), /run-quiet/);
    assert.ok(!read("AGENTS.md").includes("kit-only:start"), "kit-only template note is stripped on install");
    assert.match(read("CLAUDE.md"), /^@AGENTS\.md$/m);
    assert.notEqual(run("git", ["check-ignore", "dist/public.js"], dir).status, 0, "!dist/public.js negation stays intact");
    const settings = JSON.parse(read(".claude/settings.json"));
    assert.equal(settings.model, "opus");
    assert.deepEqual(settings.permissions.allow, ["Bash(ls)"]);
    assert.ok(settings.permissions.deny.includes("Read(./x)") && settings.permissions.deny.length > 1 && settings.hooks.PreToolUse.length);
    assert.match(res.stdout, /Left alone[\s\S]*\.githooks\/pre-commit/);
    assert.ok(fs.existsSync(path.join(dir, "docs/wiki/decisions/_template.md")));
    assert.deepEqual(fs.readdirSync(path.join(dir, "docs/wiki/decisions")), ["_template.md"]);

    git(dir, "add", ".");
    git(dir, "commit", "-qm", "kit");
    install(dir);
    assert.equal(git(dir, "status", "--porcelain"), "", "a second run changes nothing");
  });
  test("strips kit-only block, stays idempotent across CRLF/edits, and preserves !.env.example", () => {
    const dir = repo();
    write(dir, ".gitignore", "!.env.example\n");
    assert.equal(install(dir).status, 0);
    const agents = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
    assert.ok(!agents.includes("kit-only:start"));
    assert.notEqual(run("git", ["check-ignore", ".env.example"], dir).status, 0, ".env.example must remain unignored");
    // Simulate Windows CRLF checkout + local edit, then re-run install: must not append duplicate AGENTS.md.
    const edited = agents.replace(/\n/g, "\r\n") + "# Local project note\r\n";
    write(dir, "AGENTS.md", edited);
    assert.equal(install(dir).status, 0);
    assert.equal(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8"), edited);
  });
  test("leaves a settings file it can't read alone", () => {
    const dir = repo();
    write(dir, ".claude/settings.json", "{ // comment\n}");
    assert.match(install(dir).stdout, /settings\.json \(couldn't merge/);
    assert.equal(fs.readFileSync(path.join(dir, ".claude/settings.json"), "utf8"), "{ // comment\n}");
  });
  test("refuses a folder that isn't a repository", () => assert.equal(install(path.join(temp, "nowhere")).status, 2));
});

describe("setup and doctor", () => {
  function installed() {
    const dir = repo();
    assert.equal(node("scripts/install.mjs", [dir], kit).status, 0);
    return dir;
  }
  const inProject = (dir, script, ...args) => run(process.execPath, [path.join(dir, "scripts", script), ...args], dir);

  const doctor = (dir) => new Promise((resolve) => {
    spawn(process.execPath, [path.join(dir, "scripts/doctor.mjs")], { cwd: dir, env: ENV, stdio: "ignore", windowsHide: true }).on("close", resolve);
  });
  const edit = (dir, file, change) => write(dir, file, change(fs.readFileSync(path.join(dir, file), "utf8")));
  const remove = (dir, file) => fs.rmSync(path.join(dir, file), { recursive: true });

  const BREAKS = {
    "Git hooks removed": (d) => remove(d, ".githooks"),
    "CI removed": (d) => remove(d, ".github"),
    "Antigravity hooks turned off": (d) => edit(d, ".agents/hooks.json", (s) => s.replaceAll("true", "false")),
    "Antigravity file tools not matched": (d) => edit(d, ".agents/hooks.json", (s) => s.replace("|view_file", "")),
    "Claude Code hooks removed": (d) => write(d, ".claude/settings.json", "{}"),
    "context watchdog broken": (d) => write(d, ".agents/hooks/context_watchdog.mjs", "syntax error"),
    "a script removed": (d) => remove(d, "scripts/run-quiet.mjs"),
    "guard broken": (d) => write(d, ".agents/hooks/lib/commands.mjs", "syntax error"),
    "secret patterns emptied": (d) => edit(d, ".agents/hooks/lib/secrets.mjs", (s) => s.replace(/const SECRET_PATTERNS = \[[\s\S]*?\n\];/, "const SECRET_PATTERNS = [];")),
    "skill link removed": (d) => remove(d, ".claude/skills"),
  };

  test("an installed project passes, and a missing layer fails", async () => {
    const dir = installed();
    assert.equal(inProject(dir, "doctor.mjs").status, 1, "before setup, Git hooks are off");
    const setup = inProject(dir, "init-workflow.mjs");
    assert.equal(setup.status, 0, setup.stdout + setup.stderr);

    const copies = ["untouched", ...Object.keys(BREAKS)].map((name, i) => {
      const copy = `${dir}-copy-${i}`;
      fs.cpSync(dir, copy, { recursive: true, verbatimSymlinks: true });
      BREAKS[name]?.(copy);
      return { name, copy };
    });
    const results = await Promise.all(copies.map(async ({ name, copy }) => [name, await doctor(copy)]));
    const expected = copies.map(({ name }) => [name, name === "untouched" ? 0 : 1]);
    assert.deepEqual(results, expected);
  });

  test("setup keeps a project's own Git hooks and doctor rejects commented/incomplete custom hooks", () => {
    const dir = installed();
    git(dir, "config", "core.hooksPath", ".husky/_");
    write(dir, ".husky/pre-commit", "#!/bin/sh\n# TODO: add scan-secrets\nnpm test\n");
    const setup = inProject(dir, "init-workflow.mjs");
    assert.equal(git(dir, "config", "core.hooksPath"), ".husky/_");
    assert.match(setup.stdout, /action needed/);
    assert.equal(setup.status, 1, "commented scan-secrets and missing pre-push must fail");
    write(dir, ".husky/pre-commit", "#!/bin/sh\nnpm test\nnode scripts/scan-secrets.mjs --staged\n");
    assert.equal(inProject(dir, "doctor.mjs").status, 1, "missing pre-push must fail");
    write(dir, ".husky/pre-push", "#!/bin/sh\nnpm run pre-push\n");
    assert.equal(inProject(dir, "doctor.mjs").status, 1, "unrelated pre-push script must not pass");
    write(dir, ".husky/pre-push", "#!/bin/sh\n.githooks/pre-push\n");
    write(dir, ".tmp/watchdog_state.json", "{corrupt");
    assert.equal(inProject(dir, "doctor.mjs").status, 0);
  });

  test("linkSkills replaces a broken symlink inside an existing .claude/skills directory", { skip: isWin && "symlink needs dev mode" }, () => {
    const dir = installed();
    fs.mkdirSync(path.join(dir, ".claude/skills"), { recursive: true });
    fs.symlinkSync("/nonexistent/broken-target", path.join(dir, ".claude/skills/ponytail-coder"));
    const setup = inProject(dir, "init-workflow.mjs");
    assert.equal(setup.status, 0, setup.stdout + setup.stderr);
  });

  test("init-workflow --protect-main exits non-zero when branch protection fails", { skip: isWin && "needs a stand-in for gh" }, () => {
    const dir = installed();
    const res = run(process.execPath, [path.join(dir, "scripts/init-workflow.mjs"), "--protect-main"], dir, {
      env: { ...fakeGh(), FAIL_API: "1" },
    });
    assert.notEqual(res.status, 0);
  });
});

describe("wiki-lint and harvest-debt", () => {
  test("wiki-lint handles inline code links, link titles, EOF frontmatter, bad dates/stale_after, broken sources and wiki secrets", () => {
    const dir = repo();
    write(
      dir,
      "docs/wiki/index.md",
      "---\ntype: index\nstatus: active\nsources: []\nverified: 2026-12-27\nstale_after: 30d\n---\n# Index\n- [ok.md](./ok.md)\n- [eof.md](./eof.md)\n"
    );
    write(
      dir,
      "docs/wiki/ok.md",
      '---\ntype: overview\nstatus: active\nsources: []\nverified: 2026-12-27\nstale_after: 30d\n---\n# Ok\nCode: `[x](missing.md)`\nLink: [idx](./index.md "Wiki Index")\n'
    );
    write(dir, "docs/wiki/eof.md", "---\ntype: overview\nstatus: active\nsources: []\nverified: 2026-12-27\nstale_after: 30d\n---");
    assert.equal(node("scripts/wiki-lint.mjs", [], dir).status, 0);

    write(
      dir,
      "docs/wiki/bad.md",
      `---\ntype: overview\nstatus: active\nsources: ["raw/missing.md"]\nverified: 2026-02-31\nstale_after: 30\n---\n# Bad\n${TOKEN}\n`
    );
    write(dir, "docs/wiki/index.md", fs.readFileSync(path.join(dir, "docs/wiki/index.md"), "utf8") + "- [bad.md](./bad.md)\n");
    const res = node("scripts/wiki-lint.mjs", [], dir);
    assert.equal(res.status, 1);
    for (const err of [/invalid verified calendar date/, /invalid stale_after/, /broken OKF source/, /GitHub token/]) {
      assert.match(res.stderr, err);
    }
  });

  test("harvest-debt preserves $& and $$ in shortcut comments and skips lockfiles", () => {
    const dir = repo();
    write(
      dir,
      "docs/wiki/debt-ledger.md",
      "---\ntype: debt\nstatus: active\nverified: 2026-01-01\nstale_after: 30d\n---\n# Debt\n<!-- HARVEST:START -->\nOLD\n<!-- HARVEST:END -->\n"
    );
    write(dir, "src/app.js", "// shortcut: replace $& and $$ carefully, upgrade at v2\n");
    write(dir, "package-lock.json", "// shortcut: should be ignored\n");
    const res = node("scripts/harvest-debt.mjs", [], dir);
    assert.equal(res.status, 0, res.stderr);
    const ledger = fs.readFileSync(path.join(dir, "docs/wiki/debt-ledger.md"), "utf8");
    assert.ok(ledger.includes("replace $& and $$ carefully, upgrade at v2"));
    assert.ok(!ledger.includes("OLD"));
    assert.ok(!ledger.includes("package-lock.json"));
  });
});

describe("offline HTML templates", () => {
  for (const rel of [
    ".agents/skills/exploratory-interview/resources/interview-template.html",
    ".agents/skills/ui-option-picker/resources/ui-picker-template.html",
  ]) {
    test(`${path.basename(rel)} is offline, syntax-valid, accessible and sandbox-safe`, () => {
      const html = fs.readFileSync(path.join(kit, rel), "utf8");
      assert.equal(html.match(/https?:\/\//), null, "zero external URLs");
      assert.match(html, /:focus-visible/);
      assert.match(html, /minmax\(min\(/);
      assert.match(html, /setTimeout\(\(\) => URL\.revokeObjectURL/);
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      assert.ok(scripts.length > 0);
      const mainScript = scripts.at(-1);
      new Function(mainScript); // throws on syntax error
      const noComments = mainScript.replace(/\/\/[^\n]*/g, "");
      assert.ok(!/\b(?:confirm|prompt)\s*\(/.test(noComments), "must not use sandbox-blocked confirm() or prompt()");
    });
  }
});
