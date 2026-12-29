// Tests for the kit itself. Run: node --test .agents/tests/kit.test.mjs
// Commands in the guard tests are text sent to the guard. None of them runs.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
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
const GL_TOK = `gl${"pat"}-${"a1B2c3D4e5".repeat(2)}`;
const OR_TOK = `sk-${"or"}-v1-${"a1b2c3d4".repeat(8)}`;
const SB_PAT = `sb${"p"}_${"a1b2c3d4".repeat(5)}`;
const SB_SEC = `sb_${"secret"}_${"a1B2c3D4e5".repeat(3)}`;
const GROQ_TOK = `gs${"k"}_${"a1B2c3D4e5".repeat(3)}`;
const XAI_TOK = `xa${"i"}-${"a1B2c3D4e5".repeat(3)}`;
const GOOG_OAUTH = `ya${"29"}.${"a1B2c3D4e5".repeat(3)}`;
const GOOG_CS = `GOC${"SPX"}-${"a1B2c3D4e5".repeat(3)}`;
const SG_TOK = `S${"G"}.${"a1B2c3D4e5f6g7h8i9j0k1"}.${"a1B2c3D4e5".repeat(4)}abc`;
const TG_TOK = `123456789:${"AA"}${"a1B2c3D4e5f".repeat(3)}`;
const SLACK_APP = `xa${"pp"}-1-A0123456789-1234567890123-${"a1b2c3d4".repeat(4)}`;
const SLACK_HOOK = `https://hooks.slack.com/${"services"}/T01234567/B01234567/${"a1B2c3D4e5".repeat(3)}`;
const DISCORD_HOOK = `https://discord.com/api/${"webhooks"}/123456789012345678/${"a1B2c3D4e5".repeat(6)}`;
const AZURE_KEY = `Account${"Key"}=${"a1B2c3D4e5".repeat(5)}==`;
const AWS_SEC = `AWS_SECRET_ACCESS_${"KEY"}=${"a1B2c3D4e5".repeat(4)}`;
const JWT_TOK = `${"eyJ"}hbGciOiJIUzI1NiJ9.${"eyJ"}zdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c`;
const GENERIC_KEY = `API_${"KEY"}="k9x2m4p7q1w8v3n6r5t0"`;
const NPM_AUTH = `//registry.npmjs.org/:_auth${"Token"}=secret9a8b7c6d5e4f`;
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
    "node scripts/run-quiet.mjs x -- cat .env", "node scripts/run-quiet.mjs x -- gh pr merge 4", "./scripts/run-quiet.sh x -- cat .env",
    "timeout 60 cat .env", "timeout -s TERM 60 git push origin main", "timeout -- 60 git push origin main", "xargs -n 1 cat .env", "env -u FOO git push origin main",
    "git -c core.hooksPath=/dev/null commit -m x", "git -ccore.hooksPath=/dev/null commit -m x", "git --config-env=core.hooksPath=X commit -m x", `git -C${onMain} commit -m x`,
    "git checkout main && git commit -m x", "git checkout -t origin/main && git commit -m x",
    "git checkout main -- && git commit -m x", "git checkout -b main -- && git commit -m x", "git checkout --unified 3 main && git commit -m x",
    "git switch -- main && git commit -m x", "git switch --create=main && git commit -m x", "git switch --force-create=main && git commit -m x",
    "git checkout -bmain && git commit -m x", "git checkout -qb main && git commit -m x", "git switch -qc main && git commit -m x",
    "git commit --no-verify -m x", "git commit -nm x", "git commit -anm x", "git commit -u -n -m x",
    "git reset --hard HEAD~1", "git clean -fdx", "git checkout -- .", "git restore .", "git restore -W -S .", "git restore --worktree -S .", "git restore -sS .",
    "git stash drop", "git stash clear", "git checkout -f main", "git switch --discard-changes feat/x",
    "gh pr merge 4", "gh -R o/r pr merge 4 --squash", "gh pr -R o/r merge 4 --squash", "gh api -X PUT repos/o/r/pulls/4/merge",
    "gh api --method=PUT repos/o/r/pulls/4/merge", "gh api repos/o/r/pulls/4/merge -f merge_method=squash", "gh api repos/o/r/pulls/4/merge -fmerge_method=squash",
    "ALLOW_AGENT_MERGE=1 gh pr merge 4",
    "git branch -D old", "git branch --delete --force old", "git worktree remove --force x",
    "rm -rf ./.git", "Remove-Item -Recurse .git", 'rmdir /s /q "D:\\"', "del /s /q D:\\*", 'Remove-Item -Recurse -Force "C:\\"',
    'Remove-Item -Path="C:\\" -Recurse', 'Remove-Item -LiteralPath:"C:\\" -Recurse',
    "Remove-Item -Recurse -Force $env:USERPROFILE", "rm -rf ~/*", "rm -rf ${HOME}", "rm -rf ${HOME}/*", "del /s /q %USERPROFILE%\\*",
    "cat ./.env", "cat -n .env", "cat -En .env", "bat -n .env", "less -n .env", "more -c .env", "Get-Content -Path:.env",
    'cat ".env.local"', "cat prod.env", "cat .envrc", "cat ~/.ssh/id_rsa", "cat ~/.ssh/id_ed25519",
    "cat cert.p12", "cat cert.pfx", "cat store.jks", "cat credentials.json", "cat ~/.npmrc",
    "cat server.key", "cat private.pem", "Get-Content .\\.env", "git add config/.env", "cat > .env <<'E'\nA=1\nE",
    "cp .env /tmp/leak", "cp other.txt .env", "rg -e foo .env", "grep -E secret .env", "rg -F secret .env",
    "Select-String -Path .env -Pattern foo", "Select-String -LiteralPath:.env -Pattern foo",
    "echo A=1 >> .env", "printf 'A=1\\n' > .env", "echo A=1 | tee .env", "Set-Content .env A=1", "Out-File -FilePath .env",
    'Out-File -InputObject "A=1" .env', "Tee-Object -Variable x .env",
    "sed -n '1p' .env", "sed -E 's/a/b/' .env", "awk '{print}' .env", "source .env", ". .env",
    `echo ${TOKEN}`, `echo ${DB_URI}`, `echo ${WHSEC}`, `echo ${NPM_TOK}`, `echo ${HF_TOK}`,
    `echo ${GL_TOK}`, `echo ${OR_TOK}`, `echo ${SB_PAT}`, `echo ${SB_SEC}`, `echo ${GROQ_TOK}`, `echo ${XAI_TOK}`,
    `echo ${GOOG_OAUTH}`, `echo ${GOOG_CS}`, `echo ${SG_TOK}`, `echo ${TG_TOK}`, `echo ${SLACK_APP}`, `echo ${SLACK_HOOK}`,
    `echo ${DISCORD_HOOK}`, `echo ${AZURE_KEY}`, `echo ${AWS_SEC}`, `echo ${JWT_TOK}`, `echo '${GENERIC_KEY}'`, `echo '${NPM_AUTH}'`,
    `echo 'client${"Secret"}: "AbCdEfGh+IjKlMnOpQr=="'`, `echo 'api_${"key"}: "0123456789abcdef0123456789abcdef"'`,
    `echo "post${"gres"}://adm${"in"}:$uperSecret99@db.example.com:5432/app"`,
  ];
  const ALLOWED_ON_BRANCH = [
    "git status", "git commit -m 'never run git push origin main'", "git commit -mfinal", "git commit -uno", "git commit -m -n",
    "git push -u origin HEAD", "git push -u origin HEAD 2>&1", "git push --force-with-lease", "git push origin feat/main",
    "git push --repo=origin feat/x", "git checkout main package.json && git commit -m x", "git checkout main -- package.json && git commit -m x",
    "git clean -nd", "git restore --staged .",
    "node scripts/run-quiet.mjs tests -- node --test",
    "echo 'http://localhost:3000?email=alice@example.com'", "echo 'ws://localhost:8080#user@domain.com'",
    "echo postgres://postgres:postgres@localhost:5432/mydb", "echo postgres://postgres:postgres@127.0.0.1:5432/mydb",
    "echo 'postgres://postgres:postgres@[::1]:5432/mydb'", "echo postgres://postgres:postgres@db:5432/app",
    "echo 'postgres://$USER:$PASS@db.example.com:5432/app'", "echo 'postgres://admin:$DB_PASSWORD@db.example.com:5432/app'",
    "echo 'postgres://admin:%DB_PASS%@db.example.com:5432/app'",
    "echo task-1234567890abcdef1234567890", "echo disk-1234567890abcdef1234567890", "echo mask-1234567890abcdef1234567890",
    "echo 'API_KEY=\"YOUR_API_KEY_HERE\"'", "echo 'const api_key = default_config_value'", "echo '_authToken=${NPM_TOKEN}'",
    "echo 'private_key: \"/etc/ssl/server.pem\"'", "echo 'privateKey: \"./certs/jwt-key.pem\"'",
    "echo 'signing_secret: \"keys/webhook/v1.pem\"'", "echo 'api_key: \"process.env.API_KEY\"'",
    "echo 'apiKey: \"AuthorizationHeader\"'", "echo 'clientSecret: \"OAuthClientSecret\"'",
    "cat > notes.md <<'E'\ngit push origin main\nE", "rg '\\.env' src", "rg -g '!*.pem'", "rg foo -g '!*.pem'",
    "sed 's/\\.env/x/' README.md", "awk '/\\.env/' README.md",
    "cat .env.example", "cat example.env", "cat src/config.env.ts", "cat certs/public-ca.pem", "cat ~/.ssh/id_rsa.pub",
    "cp .env.example .env", "Copy-Item -Destination .env -Path .env.example",
    "rm -rf node_modules", "rm -rf ~/tmp/build", "rm -rf dist/*",
    "gh pr create --fill", "gh api repos/o/r/pulls/4/merge", "gh api -X GET repos/o/r/pulls/4/merge",
  ];
  const BLOCKED_ON_MAIN = [
    "git commit -m x", "ALLOW_MAIN_COMMIT=1 git commit -m x", "node scripts/run-quiet.mjs c -- git commit -m x",
    "git push", "git push origin 2>&1", "git push origin >push.log 2>&1", "git push origin 2>/dev/null",
    "git merge feat/x", "ALLOW_AGENT_MERGE=1 git merge feat/x", "git reset --hard HEAD~1",
    "git cherry-pick abc123", "git revert abc123", "git rebase feat/x", "git am patch.mbox",
    "git pull origin feat/x", "git pull -S origin feat/x", "git pull -j origin feat/x", "git pull --no-ff origin main",
  ];
  const ALLOWED_ON_MAIN = [
    "git merge --ff-only origin/main", "git merge-base a b", "git log --grep merge",
    "git push --tags", "git push origin --tags", "git pull --ff-only origin main", "git pull origin main", "git pull -j4 origin main",
    "git switch -c feat/new && git commit -m x", "git switch -t origin/feat/new && git commit -m x",
    "git checkout -b feat/new -- && git commit -m x",
    "git checkout -qb feat/new && git commit -m x", "git switch -qc feat/new && git commit -m x", "git switch --force-create=feat/new && git commit -m x",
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

  test("findSecret stays linear-time on long minified dot-chained lines (no ReDoS)", async () => {
    const { findSecret } = await import("../hooks/lib/secrets.mjs");
    const minified = "a.b.".repeat(50000);
    const t0 = performance.now();
    assert.equal(findSecret(minified), null);
    assert.equal(findSecret(`${minified} http://example.com`), null);
    assert.ok(performance.now() - t0 < 1000, "findSecret must not backtrack quadratically");
  });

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

  test("non-main default branch (develop) is guarded by agent hook and pre-push hook", () => {
    const dir = path.join(temp, "repo-develop");
    fs.mkdirSync(dir);
    git(dir, "init", "-q", "-b", "develop");
    write(dir, "README.md", "hi\n");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "init");
    const origin = `${dir}.git`;
    git(temp, "clone", "-q", "--bare", dir, origin);
    git(dir, "remote", "add", "origin", origin);
    git(dir, "fetch", "-q", "origin");
    git(dir, "remote", "set-head", "origin", "develop");
    assert.equal(ask(HARNESSES.antigravity.shell("git commit -m x", dir)), "deny");
    assert.equal(ask(HARNESSES.antigravity.shell("git push", dir)), "deny");
    assert.equal(ask(HARNESSES.antigravity.shell("git push origin develop", dir)), "deny");

    // Also verify .githooks/pre-push blocks develop and allows feature branches.
    const hooksPath = path.join(kit, ".githooks").replace(/\\/g, "/");
    write(dir, "a.txt", "1\n");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "c2");
    const badPush = run("git", ["-c", `core.hooksPath=${hooksPath}`, "push", "-q", "origin", "develop"], dir);
    assert.notEqual(badPush.status, 0, "pre-push must block default branch develop");
    const okPush = run("git", ["-c", `core.hooksPath=${hooksPath}`, "push", "-q", "origin", "HEAD:refs/heads/feat/ok"], dir);
    assert.equal(okPush.status, 0, okPush.stderr);
  });

  test("a new repository's first commit may go on main", () => {
    const dir = path.join(temp, "empty");
    fs.mkdirSync(dir);
    git(dir, "init", "-q", "-b", "main");
    assert.equal(ask(HARNESSES.antigravity.shell("git commit -m first", dir)), "allow");
  });

  test("file tools (active Antigravity, legacy Antigravity, Claude/Codex, allow comments, .npmrc)", () => {
    const agy = (name, args) => ask({ toolCall: { name, args }, workspacePaths: [onBranch] });
    const other = (tool_name, tool_input) => ask({ tool_name, tool_input, cwd: onBranch });
    // Active Antigravity tools
    assert.equal(agy("read_file", { Path: "/p/.env" }), "deny");
    assert.equal(agy("read_file", { Path: "/p/.env.example" }), "allow");
    assert.equal(agy("read_file", { Path: "/p/certs/public-ca.pem" }), "allow");
    assert.equal(agy("read_file", { Path: "/p/package-lock.json" }), "deny");
    assert.equal(agy("read_file", { Path: "/p/package-lock.json", StartLine: 1, EndLine: 20 }), "allow");
    assert.equal(agy("write_file", { Path: "/p/.env", Content: "A=1" }), "deny");
    assert.equal(agy("write_file", { Path: "/p/cfg.ts", Content: TOKEN }), "deny");
    assert.equal(agy("write_file", { Path: "/p/docker-compose.yml", Content: "DATABASE_URL=postgres://postgres:postgres@db:5432/app\n" }), "allow");
    assert.equal(agy("write_file", { Path: "/p/cfg.ts", Content: `const u = "${DB_URI}"; // secret-guard: allow\n` }), "allow");
    assert.equal(agy("write_file", { Path: "/p/cfg.ts", Content: `// secret-guard: allow\nconst t = "${TOKEN}";\n` }), "deny", "allow comment is line-scoped");
    assert.equal(agy("write_file", { Path: "/p/docs/wiki/deployment/inventory.md", Content: `password: correct-horse-battery-staple # secret-guard: allow\n` }), "deny", "inventory.md ignores allow comments");
    assert.equal(agy("edit_file", { Path: "/p/.env", Target: "A=0", Replacement: "A=1" }), "deny");
    assert.equal(agy("edit_file", { Path: "/p/a.js", Target: "x", Replacement: TOKEN }), "deny");
    assert.equal(agy("edit_file", { Path: "/p/a.js", Target: TOKEN, Replacement: "" }), "allow", "removing a secret via edit_file Target");
    assert.equal(agy("manage_task", { Action: "send_input", TaskId: "t1", Input: "cat .env\n" }), "deny");
    assert.equal(agy("manage_task", { Action: "send_input", TaskId: "t1", Input: "git push origin main" }), "deny");
    assert.equal(agy("manage_task", { Action: "status", TaskId: "t1" }), "allow");
    assert.equal(agy("manage_task", { Action: "send_input", TaskId: "t1", Input: "npm test\n" }), "allow");
    // Legacy Antigravity tools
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
    // Claude / Codex tools
    assert.equal(other("MultiEdit", { file_path: "a.js", edits: [{ old_string: "a", new_string: TOKEN }] }), "deny");
    assert.equal(other("NotebookEdit", { notebook_path: "nb.ipynb", new_source: WHSEC }), "deny");
    assert.equal(other("apply_patch", { command: "*** Begin Patch\n*** Add File: .env\n+A=1\n*** End Patch" }), "deny");
    assert.equal(other("apply_patch", { command: `*** Begin Patch\n*** Update File: a.js\n-${TOKEN}\n+x\n*** End Patch` }), "none", "removing a secret");

    // Tracked .npmrc without secrets is readable/writable; gitignored .npmrc is blocked for both Read and Write.
    const npmRepo = repo("feat/npmrc");
    write(npmRepo, ".npmrc", "shamefully-hoist=true\n");
    assert.equal(ask({ tool_name: "Read", tool_input: { file_path: path.join(npmRepo, ".npmrc") }, cwd: npmRepo }), "none");
    assert.equal(ask({ tool_name: "Write", tool_input: { file_path: path.join(npmRepo, ".npmrc"), content: "shamefully-hoist=true\n" }, cwd: npmRepo }), "none");
    write(npmRepo, ".gitignore", ".npmrc\n");
    assert.equal(ask({ tool_name: "Read", tool_input: { file_path: path.join(npmRepo, ".npmrc") }, cwd: npmRepo }), "deny");
    assert.equal(ask({ tool_name: "Write", tool_input: { file_path: path.join(npmRepo, ".npmrc"), content: "shamefully-hoist=true\n" }, cwd: npmRepo }), "deny");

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
  test("catches secrets in UTF-16LE/BE files and -diff files on both staged and commit ranges", () => {
    const dir = repo("feat/enc");
    // UTF-16LE with BOM and secret on line 2 (tests the 0x0A 0x00 split offset!)
    const leContent = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`header=ok\r\ntoken=${TOKEN}\r\n`, "utf16le")]);
    fs.writeFileSync(path.join(dir, "win.txt"), leContent);
    // UTF-16BE with BOM
    const beBody = Buffer.from(`header=ok\nkey=${WHSEC}\n`, "utf16le");
    beBody.swap16();
    fs.writeFileSync(path.join(dir, "be.txt"), Buffer.concat([Buffer.from([0xfe, 0xff]), beBody]));
    // -diff in .gitattributes
    write(dir, ".gitattributes", "*.nodiff -diff\n");
    write(dir, "hidden.nodiff", `secret=${NPM_TOK}\n`);
    git(dir, "add", ".");
    const staged = scan(dir);
    assert.equal(staged.status, 1);
    assert.match(staged.stderr, /win\.txt:2: .*GitHub token/);
    assert.match(staged.stderr, /be\.txt:2: .*Stripe webhook secret/);
    assert.match(staged.stderr, /hidden\.nodiff:1: .*npm token/);

    git(dir, "commit", "-qm", "binary secrets");
    const rangeRes = scan(dir, "HEAD~1..HEAD");
    assert.equal(rangeRes.status, 1);
    assert.match(rangeRes.stderr, /win\.txt:2:/);
    assert.match(rangeRes.stderr, /be\.txt:2:/);
    assert.match(rangeRes.stderr, /hidden\.nodiff:1:/);
  });
  test("allows dev database URLs and reviewed secret-guard: allow lines", () => {
    const dir = repo("feat/devdb");
    write(
      dir,
      "docker-compose.yml",
      [
        "services:",
        "  app:",
        "    environment:",
        "      - DATABASE_URL=postgres://postgres:postgres@localhost:5432/app",
        "      - COMPOSE_DB=postgres://postgres:postgres@db:5432/app",
        "      - PROD_TEMPLATE=postgres://$USER:$PASS@prod.example.com:5432/app",
        `      - TEST_FIXTURE=${DB_URI} # secret-guard: allow`,
      ].join("\n") + "\n"
    );
    git(dir, "add", ".");
    assert.equal(scan(dir).status, 0);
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
  test("old logs are deleted, and recent ones and other files are left alone", () => {
    const dir = repo();
    const names = () => fs.readdirSync(path.join(dir, ".tmp/logs"));
    const quiet = () => node("scripts/run-quiet.mjs", ["new", "--", process.execPath, "-e", ""], dir);
    for (let i = 0; i < 60; i++) write(dir, `.tmp/logs/recent-${i}.log`, "x");
    quiet();
    assert.equal(names().length, 61, "another run may still be writing a recent log");
    fs.rmSync(path.join(dir, ".tmp"), { recursive: true });
    for (let i = 0; i < 60; i++) {
      write(dir, `.tmp/logs/old-${i}.log`, "x");
      fs.utimesSync(path.join(dir, `.tmp/logs/old-${i}.log`), 1000 + i, 1000 + i);
    }
    write(dir, ".tmp/logs/notes.txt", "mine\n");
    quiet();
    const left = names();
    assert.equal(left.filter((name) => name.endsWith(".log")).length, 50);
    assert.ok(left.includes("old-59.log") && !left.includes("old-10.log") && left.includes("notes.txt") && left.some((name) => name.startsWith("new-")));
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
else if (args[1] === "repos/{owner}/{repo}") {
  if (e.FAIL_API) { console.error("HTTP 403"); process.exit(1); }
  console.log(JSON.stringify({ full_name: "o/r", default_branch: e.DEFAULT_BRANCH || "main" }));
} else if (args.includes("PUT")) {
  if (e.URL_OUT) fs.writeFileSync(e.URL_OUT, args.find((a) => a.startsWith("repos/")) || "");
  fs.writeFileSync(e.SENT, fs.readFileSync(0));
} else {
  const hasSent = e.SENT && fs.existsSync(e.SENT);
  if (!hasSent && e.EXISTING === "404") { console.error("HTTP 404: Branch not protected"); process.exit(1); }
  console.log(!hasSent && e.EXISTING ? e.EXISTING : (e.LIVE || "{}"));
}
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
    write(dir, ".gitignore", ".env\n.env.*\n*.key\n*.pem\ndata/\n.claude/settings.local.json\nCLAUDE.local.md\nnode_modules/\n.venv/\nout/\n.tmp/\n.worktrees/\n");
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
  test("removes a merged branch, allows build/identical ignored files (including >1MB), and leaves the main folder's branch alone", () => {
    const p = project();
    const bigBuf = Buffer.alloc(1200 * 1024, 0x41);
    write(p.dir, "data/shared.sqlite", "same-bytes");
    fs.mkdirSync(path.join(p.dir, "data"), { recursive: true });
    fs.writeFileSync(path.join(p.dir, "data/large-same.bin"), bigBuf);
    const folder = branch(p, "feat/a");
    write(folder, "out/bundle.js", "build output");
    write(folder, ".tmp/logs/run.log", "ephemeral log");
    write(folder, "data/shared.sqlite", "same-bytes");
    fs.mkdirSync(path.join(folder, "data"), { recursive: true });
    fs.writeFileSync(path.join(folder, "data/large-same.bin"), bigBuf);
    git(p.dir, "checkout", "-qb", "my-work");
    const res = wt(p.dir, ["cleanup", "feat/a"], MERGED);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(!fs.existsSync(folder));
    assert.equal(git(p.dir, "branch", "--list", "feat/a"), "");
    assert.equal(git(p.origin, "branch", "--list", "feat/a"), "");
    assert.equal(git(p.dir, "branch", "--show-current"), "my-work");
  });
  test("stops and lists unsaved files, ignored local data/configs/secrets, >1MB modified files, and extra commits", () => {
    const p = project();
    const bigA = Buffer.alloc(1200 * 1024, 0x41);
    const bigB = Buffer.alloc(1200 * 1024, 0x41);
    bigB[bigB.length - 1] = 0x42;
    fs.mkdirSync(path.join(p.dir, "data"), { recursive: true });
    fs.writeFileSync(path.join(p.dir, "data/large-diff.bin"), bigA);
    const folder = branch(p, "feat/b");
    write(folder, "extra.txt", "x");
    git(folder, "add", ".");
    git(folder, "commit", "-qm", "late fix");
    write(folder, "notes/draft.md", "x");
    write(folder, ".env", "A=1");
    write(folder, "dev.key", "secret-key");
    write(folder, "data/DEV.KEY", "upper-secret-key");
    write(folder, ".env.local/secret.txt", "B=2");
    write(folder, "data/dev.sqlite", "local-db");
    write(folder, "data/customer-notes.txt", "customer notes");
    write(folder, ".claude/settings.local.json", '{"local":true}');
    write(folder, "CLAUDE.local.md", "local notes");
    fs.writeFileSync(path.join(folder, "data/large-diff.bin"), bigB);
    const res = wt(p.dir, ["cleanup", "feat/b"], MERGED);
    assert.equal(res.status, 1);
    for (const lost of [
      /STOPPED: nothing was deleted/, /notes\/draft\.md/, /!! \.env/, /!! dev\.key/, /!! data\/DEV\.KEY/,
      /!! \.env\.local\/secret\.txt/, /!! data\/dev\.sqlite/, /!! data\/customer-notes\.txt/,
      /!! \.claude\/settings\.local\.json/, /!! CLAUDE\.local\.md/, /!! data\/large-diff\.bin/, /late fix/,
    ]) {
      assert.match(res.stderr, lost);
    }
    assert.ok(fs.existsSync(path.join(folder, "data/dev.sqlite")));
    assert.notEqual(git(p.dir, "branch", "--list", "feat/b"), "");
  });
  test("cleanup succeeds when kit was installed and committed before init-workflow ran", () => {
    const p = project();
    assert.equal(node("scripts/install.mjs", [p.dir], kit).status, 0);
    git(p.dir, "add", ".");
    git(p.dir, "commit", "-qm", "install kit before init");
    git(p.dir, "push", "-q", "origin", "main");
    const init = run(process.execPath, [path.join(p.dir, "scripts/init-workflow.mjs")], p.dir);
    assert.equal(init.status, 0, init.stdout + init.stderr);
    assert.equal(git(p.dir, "status", "--porcelain"), "", ".claude/skills must not show as untracked");
    const folder = branch(p, "feat/clean-link");
    assert.equal(git(folder, "status", "--porcelain"), "");
    const res = wt(p.dir, ["cleanup", "feat/clean-link"], MERGED);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(!fs.existsSync(folder));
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
  test("keeps new work on origin when a merged branch name is used again", () => {
    const p = project();
    branch(p, "fix/login");
    // Someone else reuses the name after the merge and pushes work.
    const other = `${p.dir}-other`;
    git(temp, "clone", "-q", p.origin, other);
    git(other, "checkout", "-q", "--no-track", "-b", "fix/login", "origin/main");
    write(other, "new.txt", "new work\n");
    git(other, "add", "new.txt");
    git(other, "commit", "-qm", "new work");
    git(other, "push", "-q", "--force", "origin", "fix/login");
    const res = wt(p.dir, ["cleanup", "fix/login"], MERGED);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /Kept origin\/fix\/login, because it isn't the version that was merged/);
    assert.equal(git(p.origin, "log", "-1", "--format=%s", "fix/login"), "new work");
    assert.equal(git(p.dir, "branch", "--list", "fix/login"), "", "the merged local branch is still cleaned up");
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

describe("todo", () => {
  const LIST = "# Todo\n```markdown\n- [ ] `feat/example`: not real\n```\n- [ ] `feat/pdf`: Export PDF\n- [ ] `fix/login`: Fix login\n- [ ] `T-001` Old style\n- [x] `feat/done`: Done\n";
  /** One origin and several clones, as on different people's computers. */
  function team(size) {
    const seed = repo();
    write(seed, "docs/wiki/todo.md", LIST);
    write(seed, ".gitignore", ".worktrees/\n");
    git(seed, "add", ".");
    git(seed, "commit", "-qm", "todo");
    const origin = `${seed}.git`;
    git(temp, "clone", "-q", "--bare", seed, origin);
    const clones = Array.from({ length: size }, (_, i) => {
      git(temp, "clone", "-q", origin, `${seed}-pc${i}`);
      fs.mkdirSync(path.join(`${seed}-pc${i}`, ".agents/skills"), { recursive: true });
      return `${seed}-pc${i}`;
    });
    return { origin, clones };
  }
  const wt = (dir, ...args) => node("scripts/worktree.mjs", args, dir);
  const takeAsync = (dir, ...args) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(kit, "scripts/worktree.mjs"), "take", ...args], { cwd: dir, env: ENV, windowsHide: true });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (status) => resolve({ dir, status, err }));
  });

  test("when several computers take the same todo at once, exactly one gets it", async () => {
    const { origin, clones } = team(4);
    const results = await Promise.all(clones.map((dir) => takeAsync(dir, "feat/pdf")));
    const won = results.filter((r) => r.status === 0);
    assert.equal(won.length, 1, JSON.stringify(results));
    for (const r of results.filter((x) => x !== won[0])) {
      assert.match(r.err, /TAKEN: 'feat\/pdf' \(test, /);
      assert.equal(git(r.dir, "branch", "--list", "feat/pdf"), "", "a refused claim leaves nothing behind");
    }
    const folder = path.join(won[0].dir, ".worktrees/feat-pdf");
    assert.equal(git(folder, "rev-parse", "HEAD"), git(origin, "rev-parse", "feat/pdf"));
    const listed = wt(clones[0], "todo").stdout;
    assert.match(listed, /\[taken: test, .*\] feat\/pdf/);
    assert.match(listed, /\[free\] fix\/login/);
    assert.match(listed, /\[no ID, so it can't be taken\] `T-001` Old style/);
    assert.ok(!/feat\/(example|done)/.test(listed));
  });

  test("--new claims work that isn't listed, once, and shows it to everyone", async () => {
    const { origin, clones } = team(3);
    assert.match(wt(clones[0], "take", "feat/chat").stderr, /add --new/);
    const results = await Promise.all(clones.map((dir) => takeAsync(dir, "feat/chat", "--new")));
    assert.equal(results.filter((r) => r.status === 0).length, 1, JSON.stringify(results));
    assert.equal(results.filter((r) => /TAKEN/.test(r.err)).length, 2);
    git(origin, "branch", "feat/not-a-claim", "main");
    const listed = wt(clones[0], "todo").stdout;
    assert.match(listed, /\[taken: test, .*\] feat\/chat \(not in the list\)/);
    assert.ok(!listed.includes("not-a-claim"));
    // Works before the project has a todo file, and together with --here.
    git(clones[1], "rm", "-q", "docs/wiki/todo.md");
    git(clones[1], "commit", "-qm", "no list");
    git(clones[1], "push", "-q", "origin", "HEAD:main");
    assert.equal(wt(clones[1], "take", "fix/typo", "--new", "--here").status, 0);
    assert.equal(git(clones[1], "branch", "--show-current"), "fix/typo");
    assert.equal(wt(clones[1], "take", "fix/x", "--nope").status, 2);
  });

  test("listing todos doesn't weaken --force-with-lease", () => {
    const { origin, clones: [a, b] } = team(2);
    assert.equal(wt(a, "take", "feat/pdf", "--here").status, 0);
    git(b, "fetch", "-q", "origin", "feat/pdf");
    git(b, "checkout", "-q", "-b", "feat/pdf", "FETCH_HEAD");
    write(b, "theirs.txt", "x\n");
    git(b, "add", "theirs.txt");
    git(b, "commit", "-qm", "their work");
    git(b, "push", "-q", "origin", "feat/pdf");
    assert.equal(wt(a, "todo").status, 0);
    assert.notEqual(run("git", ["push", "--force-with-lease", "origin", "HEAD"], a).status, 0);
    assert.equal(git(origin, "log", "-1", "--format=%s", "feat/pdf"), "their work");
  });

  test("a branch that already exists on origin counts as taken, even with no commits of its own", () => {
    const { origin, clones: [dir] } = team(1);
    git(origin, "branch", "feat/pdf", "main");
    assert.match(wt(dir, "take", "feat/pdf").stderr, /TAKEN/);
  });

  test("refuses finished or unknown todos, a dirty folder with --here, and an unreachable origin, without claiming", () => {
    const { origin, clones: [a, b] } = team(2);
    assert.match(wt(a, "take", "feat/done").stderr, /isn't in docs\/wiki\/todo\.md/);
    // b still has the old list on disk after a removes the item on origin.
    write(a, "docs/wiki/todo.md", "# Todo\n- [ ] `fix/login`: Fix login\n");
    git(a, "commit", "-qam", "finish pdf");
    git(a, "push", "-q", "origin", "main");
    assert.match(wt(b, "take", "feat/pdf").stderr, /isn't in/);
    write(b, "README.md", "changed\n");
    assert.match(wt(b, "take", "fix/login", "--here").stderr, /uncommitted changes/);
    git(b, "remote", "set-url", "origin", path.join(temp, "gone.git"));
    assert.match(wt(b, "take", "fix/login").stderr, /couldn't reach origin/);
    assert.equal(git(origin, "branch", "--list", "f*"), "");
  });

  test("--here works in the current folder, and rebasing keeps the claim", () => {
    const { clones: [a, b] } = team(2);
    assert.equal(wt(a, "take", "fix/login", "--here").status, 0);
    assert.equal(git(a, "branch", "--show-current"), "fix/login");
    write(b, "other.txt", "x\n");
    git(b, "add", "other.txt");
    git(b, "commit", "-qm", "other");
    git(b, "push", "-q", "origin", "HEAD:main");
    assert.equal(wt(a, "sync").status, 0);
    git(a, "push", "-q", "-u", "--force-with-lease", "origin", "HEAD");
    assert.match(wt(b, "take", "fix/login").stderr, /TAKEN/);
    assert.match(wt(a, "take", "fix/login").stderr, /Continue there/);
  });

  test("giving a todo back frees it, unless work was pushed", () => {
    const { origin, clones: [a, b] } = team(2);
    assert.equal(wt(a, "take", "feat/pdf").status, 0);
    wt(b, "cleanup", "feat/pdf", "--force-abandon");
    assert.match(wt(b, "take", "feat/pdf").stderr, /TAKEN/, "another computer can't release it");
    git(b, "fetch", "-q", "origin", "feat/pdf:feat/pdf");
    assert.match(wt(b, "take", "feat/pdf").stderr, /TAKEN/, "a copy of the branch isn't a claim");
    assert.match(wt(b, "cleanup", "feat/pdf", "--force-abandon").stdout, /Kept origin\/feat\/pdf/, "and can't release it either");
    assert.match(wt(a, "take", "feat/pdf").stderr, /already taken 'feat\/pdf'\. Continue there/);
    const asked = wt(a, "cleanup", "feat/pdf");
    assert.equal(asked.status, 1, "asks before giving it back");
    assert.match(asked.stderr, /the claim is released and anyone can take it/);
    git(a, "remote", "set-url", "origin", path.join(temp, "gone.git"));
    assert.match(wt(a, "cleanup", "feat/pdf", "--force-abandon").stderr, /couldn't reach origin.*Nothing was deleted/);
    git(a, "remote", "set-url", "origin", origin);
    git(origin, "config", "receive.denyDeletes", "true");
    assert.match(wt(a, "cleanup", "feat/pdf", "--force-abandon").stdout, /stays taken until a person deletes/);
    git(origin, "config", "receive.denyDeletes", "false");
    git(origin, "branch", "-D", "feat/pdf");
    assert.equal(wt(a, "take", "feat/pdf").status, 0);
    assert.match(wt(a, "cleanup", "feat/pdf", "--force-abandon").stdout, /Released/);
    assert.equal(wt(b, "take", "feat/pdf").status, 0);
    const folder = path.join(b, ".worktrees/feat-pdf");
    write(folder, "work.txt", "x\n");
    git(folder, "add", "work.txt");
    git(folder, "commit", "-qm", "work");
    git(folder, "push", "-q", "origin", "HEAD");
    assert.match(wt(b, "cleanup", "feat/pdf", "--force-abandon").stdout, /Kept origin\/feat\/pdf/);
    assert.match(wt(a, "take", "feat/pdf").stderr, /TAKEN/);
  });

  test("a local branch that was never claimed doesn't count as a claim", () => {
    const { origin, clones: [a, b] } = team(2);
    assert.equal(wt(a, "new", "feat/pdf").status, 0);
    assert.match(wt(a, "take", "feat/pdf").stderr, /isn't claimed on origin/);
    assert.equal(git(origin, "branch", "--list", "feat/pdf"), "");
    assert.equal(wt(b, "take", "feat/pdf").status, 0);
    assert.match(wt(a, "take", "feat/pdf").stderr, /TAKEN/);
  });

  test("an old claim doesn't count for a newer one with the same ID", () => {
    const { origin, clones: [a, b, c] } = team(3);
    assert.equal(wt(a, "take", "feat/pdf").status, 0);
    git(origin, "branch", "-D", "feat/pdf"); // merged, or freed by a person on GitHub
    assert.equal(wt(b, "take", "feat/pdf").status, 0);
    assert.match(wt(a, "take", "feat/pdf").stderr, /TAKEN/);
    assert.ok(!wt(a, "cleanup", "feat/pdf").stderr.includes("the claim is released"));
    assert.match(wt(a, "cleanup", "feat/pdf", "--force-abandon").stdout, /Kept origin\/feat\/pdf/);
    assert.match(wt(c, "take", "feat/pdf").stderr, /TAKEN/);
    assert.match(wt(b, "take", "feat/pdf").stderr, /Continue there/);
  });

  test("a claim counts when origin accepted it but the answer got lost", { skip: isWin && "needs a stand-in for git" }, () => {
    const { clones: [a, b] } = team(2);
    const real = run("which", ["git"]).stdout.trim();
    const bin = path.join(temp, "lossy-bin");
    write(bin, "git", `#!/bin/sh\n"${real}" "$@"\nstatus=$?\n[ "$1" = push ] && exit 1\nexit $status\n`);
    fs.chmodSync(path.join(bin, "git"), 0o755);
    const env = { ...ENV, PATH: `${bin}${path.delimiter}${ENV.PATH}` };
    const res = node("scripts/worktree.mjs", ["take", "feat/pdf"], a, { env });
    assert.equal(res.status, 0, res.stderr);
    assert.match(node("scripts/worktree.mjs", ["take", "feat/pdf"], b, { env }).stderr, /TAKEN/);
  });

  // Runs on Windows too, where these links are junctions and Git doesn't delete them safely.
  test("cleanup removes the whole folder, and nothing that a link in it points to", () => {
    const { clones: [a] } = team(1);
    write(a, "shared/keep.txt", "keep\n");
    assert.equal(wt(a, "take", "feat/pdf").status, 0);
    const folder = path.join(a, ".worktrees/feat-pdf");
    fs.symlinkSync(path.join(a, "shared"), path.join(folder, "node_modules"), "junction");
    fs.mkdirSync(path.join(folder, "packages/app"), { recursive: true });
    fs.symlinkSync(path.join(a, "shared"), path.join(folder, "packages/app/linked"), "junction");
    const res = wt(a, "cleanup", "feat/pdf", "--force-abandon");
    assert.equal(res.status, 0, res.stderr);
    assert.equal(fs.existsSync(folder), false, "the folder is gone");
    assert.equal(fs.readFileSync(path.join(a, "shared/keep.txt"), "utf8"), "keep\n");
  });
});

describe("GitHub protection", () => {
  test("requires the checks that CI really creates and parses YAML triggers accurately", async () => {
    const { REQUIRED_CHECKS, ciCoversBranch } = await import("../../scripts/protect-main.mjs");
    const ci = fs.readFileSync(path.join(kit, ".github/workflows/ci-guardrails.yml"), "utf8");
    const [, name] = /^    name: (.+)$/m.exec(ci);
    const systems = /os: \[(.+)\]/.exec(ci)[1].split(", ");
    assert.deepEqual(REQUIRED_CHECKS, systems.map((os) => name.replace("${{ matrix.os }}", os)));
    assert.equal(ciCoversBranch(ci, "main"), true);
    assert.equal(ciCoversBranch(ci, "develop"), true);
    assert.equal(ciCoversBranch("on:\n  pull_request:\n    branches: [main, master]\n", "develop"), false);
    assert.equal(ciCoversBranch("on:\n  pull_request:\n    branches:\n      - develop\n", "develop"), true);
    assert.equal(ciCoversBranch("on:\n  pull_request:\n    branches:\n    - develop\n", "develop"), true, "0-indent YAML sequence");
    assert.equal(ciCoversBranch("on:\n  pull_request:\n    branches-ignore:\n    - develop\n", "develop"), false, "0-indent branches-ignore must reject");
    assert.equal(ciCoversBranch("on:\n  pull_request:\n    branches-ignore: [develop]\n", "develop"), false);
    assert.equal(ciCoversBranch("on:\n  - push\n  - pull_request\n", "develop"), true);
    assert.equal(ciCoversBranch('on: "pull_request"\n', "develop"), true);
    assert.equal(ciCoversBranch("on:\n  workflow_dispatch:\n    inputs:\n      pull_request:\n        description: x\n", "main"), false, "nested input must not match on.pull_request");
  });
  test("sends real JSON types, merges stricter settings with app_id and principals, URL-encodes branch, and stops if CI skips default branch", { skip: isWin && "needs a stand-in for gh" }, () => {
    const live = { required_pull_request_reviews: {}, enforce_admins: { enabled: true }, required_status_checks: { checks: [{ context: "workflow-guardrails (ubuntu-latest)", app_id: 15368 }, { context: "workflow-guardrails (windows-latest)", app_id: 15368 }] } };
    const sent1 = path.join(temp, "sent-1.json");
    const urlOut = path.join(temp, "url-1.txt");
    const res1 = node("scripts/protect-main.mjs", [], kit, { env: { ...fakeGh(), DEFAULT_BRANCH: "release/main", SENT: sent1, URL_OUT: urlOut, EXISTING: "404", LIVE: JSON.stringify(live) } });
    assert.equal(res1.status, 0, res1.stderr);
    assert.equal(fs.readFileSync(urlOut, "utf8"), "repos/o/r/branches/release%2Fmain/protection");
    const body1 = JSON.parse(fs.readFileSync(sent1, "utf8"));
    assert.equal(body1.enforce_admins, true);
    assert.equal(body1.restrictions, null);
    assert.ok(Array.isArray(body1.required_status_checks.checks));
    assert.equal(body1.required_status_checks.contexts, undefined);

    // Preserves stricter existing branch protection settings including app_id pinning and principals.
    const sent2 = path.join(temp, "sent-2.json");
    const stricter = {
      required_status_checks: {
        strict: false,
        checks: [
          { context: "lint", app_id: 15368 },
          { context: "workflow-guardrails (ubuntu-latest)", app_id: 15368 },
        ],
      },
      enforce_admins: { enabled: false },
      required_pull_request_reviews: {
        required_approving_review_count: 2,
        dismiss_stale_reviews: true,
        require_code_owner_reviews: true,
        dismissal_restrictions: { users: [{ login: "alice" }], teams: [{ slug: "core" }], apps: [{ slug: "ci-bot" }] },
      },
      restrictions: { users: [{ login: "bob" }], teams: [], apps: [] },
      required_linear_history: { enabled: true },
      required_conversation_resolution: { enabled: true },
    };
    const res2 = node("scripts/protect-main.mjs", [], kit, { env: { ...fakeGh(), SENT: sent2, EXISTING: JSON.stringify(stricter), LIVE: JSON.stringify(live) } });
    assert.equal(res2.status, 0, res2.stderr);
    const body2 = JSON.parse(fs.readFileSync(sent2, "utf8"));
    assert.equal(body2.required_pull_request_reviews.required_approving_review_count, 2);
    assert.equal(body2.required_pull_request_reviews.dismiss_stale_reviews, true);
    assert.equal(body2.required_pull_request_reviews.require_code_owner_reviews, true);
    assert.deepEqual(body2.required_pull_request_reviews.dismissal_restrictions, { users: ["alice"], teams: ["core"], apps: ["ci-bot"] });
    assert.deepEqual(body2.restrictions, { users: ["bob"], teams: [], apps: [] });
    assert.equal(body2.required_linear_history, true);
    assert.equal(body2.required_conversation_resolution, true);
    assert.deepEqual(body2.required_status_checks.checks, [
      { context: "lint", app_id: 15368 },
      { context: "workflow-guardrails (ubuntu-latest)", app_id: 15368 },
      { context: "workflow-guardrails (windows-latest)" },
    ]);

    // Fails when readback is incomplete.
    const sent3 = path.join(temp, "sent-3.json");
    assert.equal(node("scripts/protect-main.mjs", [], kit, { env: { ...fakeGh(), SENT: sent3, EXISTING: "404", LIVE: "{}" } }).status, 1);

    // Refuses to lock a repo whose default branch isn't covered by ci-guardrails.yml.
    const narrowRepo = repo("develop");
    write(narrowRepo, ".github/workflows/ci-guardrails.yml", "name: CI\non:\n  pull_request:\n    branches: [main, master]\n");
    const sent4 = path.join(temp, "sent-4.json");
    const locked = node("scripts/protect-main.mjs", [], narrowRepo, { env: { ...fakeGh(), DEFAULT_BRANCH: "develop", SENT: sent4, EXISTING: "404", LIVE: JSON.stringify(live) } });
    assert.equal(locked.status, 1);
    assert.match(locked.stderr, /does not run on pull requests to 'develop'/);
    assert.ok(!fs.existsSync(sent4), "must not call PUT when CI does not cover default branch");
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
    assert.ok(!fs.existsSync(path.join(dir, "LICENSE")), "LICENSE is skipped on install");
    assert.notEqual(run("git", ["check-ignore", "dist/public.js"], dir).status, 0, "!dist/public.js negation stays intact");
    const settings = JSON.parse(read(".claude/settings.json"));
    assert.equal(settings.model, "opus");
    assert.deepEqual(settings.permissions.allow, ["Bash(ls)"]);
    assert.ok(settings.permissions.deny.includes("Read(./x)") && settings.permissions.deny.length > 1 && settings.hooks.PreToolUse.length);
    assert.match(res.stdout, /Left alone[\s\S]*\.githooks\/pre-commit/);
    assert.ok(fs.existsSync(path.join(dir, "docs/wiki/decisions/_template.md")));
    assert.deepEqual(fs.readdirSync(path.join(dir, "docs/wiki/decisions")), ["_template.md"]);
    assert.ok(fs.existsSync(path.join(dir, ".agents/kit-manifest.json")));

    git(dir, "add", ".");
    git(dir, "commit", "-qm", "kit");
    install(dir);
    assert.equal(git(dir, "status", "--porcelain"), "", "a second run changes nothing");
  });
  test("upgrades unedited kit files cleanly, replaces kit hooks in place, preserves custom hooks/edits, and passes doctor", () => {
    const dir = repo();
    // Simulate a pre-manifest installation from an earlier kit commit plus user customizations.
    const oldCommit = git(kit, "rev-list", "--max-parents=0", "HEAD").split(/\r?\n/)[0];
    const oldHook = git(kit, "show", `${oldCommit}:scripts/run-quiet.sh`);
    write(dir, "scripts/run-quiet.sh", oldHook + "\n");
    write(dir, "scripts/harvest-debt.mjs", "// my customized harvester\n");
    write(dir, ".claude/settings.json", JSON.stringify({
      permissions: { deny: ["Read(./.env)", "Read(./.env.*)", "Read(./my-secret)"] },
      hooks: {
        PreToolUse: [
          { matcher: "Bash", hooks: [{ type: "command", command: "echo user-hook" }] },
          {
            matcher: "Bash|Read|Write|Edit",
            hooks: [
              { type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.agents/hooks/pre_tool_use.mjs"', timeout: 10 },
              { type: "command", command: "echo shared-matcher-hook" },
            ],
          },
        ],
      },
    }, null, 2));
    write(dir, ".agents/hooks.json", JSON.stringify({
      "workflow-guard-and-rtk": {
        enabled: true,
        PreToolUse: [{ matcher: "run_command|view_file", hooks: [{ type: "command", command: "node ./hooks/pre_tool_use.mjs", timeout: 10 }] }],
      },
      "my-custom-hook": { enabled: true, PostToolUse: [] },
    }, null, 2));

    const res = install(dir);
    assert.equal(res.status, 0, res.stderr);
    const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
    // Unedited older kit file updated; user-customized file preserved and listed.
    assert.equal(read("scripts/run-quiet.sh"), fs.readFileSync(path.join(kit, "scripts/run-quiet.sh"), "utf8"));
    assert.equal(read("scripts/harvest-debt.mjs"), "// my customized harvester\n");
    assert.match(res.stdout, /Left alone[\s\S]*scripts\/harvest-debt\.mjs/);
    // Claude settings: kit hook replaced in place (no duplicate), both user hooks (separate & shared matcher) preserved, retired Read(./.env.*) removed.
    const claude = JSON.parse(read(".claude/settings.json"));
    const preCmds = claude.hooks.PreToolUse.flatMap((g) => g.hooks.map((h) => h.command));
    assert.equal(preCmds.filter((c) => c.includes("pre_tool_use.mjs")).length, 1);
    assert.ok(preCmds.includes("echo user-hook"));
    assert.ok(preCmds.includes("echo shared-matcher-hook"));
    assert.match(claude.hooks.PreToolUse.find((g) => g.hooks.some((h) => h.command.includes("pre_tool_use.mjs"))).matcher, /NotebookEdit/);
    assert.ok(!claude.permissions.deny.includes("Read(./.env.*)"));
    assert.ok(claude.permissions.deny.includes("Read(./my-secret)"));
    // Antigravity hooks: workflow-guard-and-rtk migrated to workflow-guard with active tool names, custom hook kept.
    const agy = JSON.parse(read(".agents/hooks.json"));
    assert.ok(!("workflow-guard-and-rtk" in agy));
    assert.ok("workflow-guard" in agy && "my-custom-hook" in agy);
    assert.match(agy["workflow-guard"].PreToolUse[0].matcher, /read_file/);
    // Upgraded project passes init + doctor.
    const init = run(process.execPath, [path.join(dir, "scripts/init-workflow.mjs")], dir);
    assert.equal(init.status, 0, init.stdout + init.stderr);

    // Manifest-tracked upgrade: simulate older manifest hash on an unedited file and verify upgrade updates it.
    const manifestPath = path.join(dir, ".agents/kit-manifest.json");
    const manifest = JSON.parse(read(".agents/kit-manifest.json"));
    write(dir, "scripts/doctor.sh", "#!/usr/bin/env bash\n# old version\n");
    const oldBuf = fs.readFileSync(path.join(dir, "scripts/doctor.sh"));
    manifest.files["scripts/doctor.sh"] = `sha256:${crypto.createHash("sha256").update(oldBuf).digest("hex")}`;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    const up = install(dir);
    assert.equal(up.status, 0, up.stderr);
    assert.match(up.stdout, /Updated 1 unedited kit file/);
    assert.equal(read("scripts/doctor.sh"), fs.readFileSync(path.join(kit, "scripts/doctor.sh"), "utf8"));
  });
  test("removes unedited files and hooks the kit no longer has, and keeps edited ones and the project's wiki", () => {
    // The files of the last kit version that still had the context reminder and eight skills.
    const old = { reminder: "// old reminder\n", skill: "---\nname: context-hygiene\n---\n", picker: "---\nname: ui-option-picker\n---\n", harvest: "// old harvester\n" };
    const hash = (text) => `sha256:${crypto.createHash("sha256").update(text).digest("hex")}`;
    const reminder = (prefix) => ({ type: "command", command: `node ${prefix}hooks/context_watchdog.mjs`, timeout: 5 });
    function oldProject() {
      const dir = repo();
      write(dir, ".agents/hooks/context_watchdog.mjs", old.reminder);
      write(dir, ".agents/skills/context-hygiene/SKILL.md", old.skill);
      write(dir, ".agents/skills/ui-option-picker/SKILL.md", old.picker);
      write(dir, ".agents/skills/ui-option-picker/my-notes.md", "mine\n");
      write(dir, ".agents/skills/my-skill/SKILL.md", "---\nname: my-skill\n---\n");
      write(dir, "scripts/harvest-debt.mjs", old.harvest);
      write(dir, "scripts/mine.mjs", "// mine\n");
      write(dir, "docs/wiki/index.md", "---\ntype: index\nstatus: active\n---\n[log](./log.md)\n");
      write(dir, "docs/wiki/log.md", "---\ntype: log\nstatus: active\n---\n");
      write(dir, ".agents/kit-manifest.json", JSON.stringify({ schema: 1, files: {
        ".agents/hooks/context_watchdog.mjs": hash(old.reminder), ".agents/skills/context-hygiene/SKILL.md": hash(old.skill),
        ".agents/skills/ui-option-picker/SKILL.md": hash(old.picker), "scripts/harvest-debt.mjs": hash(old.harvest),
        "scripts/../README.md": hash("hello\n"),
      } }));
      write(dir, ".agents/hooks.json", JSON.stringify({ "context-pressure-watchdog": { enabled: true, PreInvocation: [reminder("./")] }, mine: { enabled: false } }));
      write(dir, ".claude/settings.json", JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [reminder(".agents/"), { type: "command", command: "echo mine" }] }] } }));
      write(dir, ".codex/hooks.json", JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [reminder(".agents/")] }] } }));
      return dir;
    }
    const has = (dir, f) => fs.existsSync(path.join(dir, f));
    const json = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));

    const dir = oldProject();
    assert.match(install(dir, "--dry-run").stdout, /Would remove .*context-hygiene/);
    assert.ok(has(dir, "scripts/harvest-debt.mjs"), "a dry run removes nothing");
    const res = install(dir);
    assert.equal(res.status, 0, res.stderr);
    for (const f of [".agents/hooks/context_watchdog.mjs", ".agents/skills/context-hygiene", "scripts/harvest-debt.mjs"]) assert.ok(!has(dir, f), f);
    for (const f of [".agents/skills/ui-option-picker/SKILL.md", ".agents/skills/ui-option-picker/my-notes.md", ".agents/skills/my-skill/SKILL.md", "scripts/mine.mjs", "docs/wiki/log.md", "README.md"]) assert.ok(has(dir, f), f);
    assert.ok(!has(dir, "docs/wiki/glossary.md"), "an upgrade adds no wiki pages");
    assert.deepEqual(Object.keys(json(dir, ".agents/hooks.json")).sort(), ["mine", "workflow-guard"]);
    assert.deepEqual(json(dir, ".claude/settings.json").hooks.UserPromptSubmit, [{ hooks: [{ type: "command", command: "echo mine" }] }]);
    assert.deepEqual(Object.keys(json(dir, ".codex/hooks.json").hooks), ["PreToolUse"]);
    const init = run(process.execPath, [path.join(dir, "scripts/init-workflow.mjs")], dir);
    assert.equal(init.status, 0, init.stdout + init.stderr);

    // When a cleaned-up config ends up identical to the kit's, its new hash is recorded in the same run.
    const manifest = () => fs.readFileSync(path.join(dir, ".agents/kit-manifest.json"), "utf8");
    const hooks = json(kit, ".agents/hooks.json");
    write(dir, ".agents/hooks.json", JSON.stringify({ ...hooks, "context-pressure-watchdog": { enabled: true, PreInvocation: [reminder("./")] } }));
    install(dir);
    const recorded = manifest();
    install(dir);
    assert.equal(manifest(), recorded, "a second run changes nothing");

    // An edited reminder stays, and so do the hooks that call it.
    const edited = oldProject();
    write(edited, ".agents/hooks/context_watchdog.mjs", "// my reminder\n");
    assert.equal(install(edited).status, 0);
    assert.ok(has(edited, ".agents/hooks/context_watchdog.mjs"));
    assert.ok(json(edited, ".agents/hooks.json")["context-pressure-watchdog"]);

    // So does an unedited one that a settings file the installer can't read still calls.
    const unreadable = oldProject();
    write(unreadable, ".claude/settings.json", '{ // comment\n "x": "context_watchdog.mjs" }');
    assert.equal(install(unreadable).status, 0);
    assert.ok(has(unreadable, ".agents/hooks/context_watchdog.mjs"));
  });
  test("keeps a removed script that the project's code still runs, and lists docs that mention removed files", () => {
    const old = {
      "scripts/harvest-debt.mjs": "// old harvester\n",
      "scripts/harvest-debt.sh": 'exec node "$(dirname "$0")/harvest-debt.mjs"\n',
      ".agents/skills/exploratory-interview/SKILL.md": "---\nname: exploratory-interview\n---\n",
    };
    const hash = (text) => `sha256:${crypto.createHash("sha256").update(text).digest("hex")}`;
    const project = () => {
      const dir = repo();
      for (const [file, text] of Object.entries(old)) write(dir, file, text);
      write(dir, "docs/raw/interviews/kickoff/pm.json", '{"schema":"agentic-exploratory-interview/v1"}\n');
      write(dir, "docs/wiki/index.md", "---\ntype: index\nstatus: active\n---\nRun harvest-debt.mjs\n");
      write(dir, ".agents/kit-manifest.json", JSON.stringify({ schema: 1, files: Object.fromEntries(Object.entries(old).map(([file, text]) => [file, hash(text)])) }));
      return dir;
    };
    const docsOnly = project();
    const removed = install(docsOnly);
    assert.equal(removed.status, 0, removed.stderr);
    for (const file of Object.keys(old)) assert.ok(!fs.existsSync(path.join(docsOnly, file)), file);
    assert.match(removed.stdout, /docs still mention[^\n]*\n  harvest-debt\.mjs: docs\/wiki\/index\.md\n/);

    // Git settings of the user must not hide a use.
    const used = project();
    git(used, "config", "submodule.recurse", "true");
    git(used, "config", "color.ui", "always");
    write(used, "package.json", '{"scripts":{"debt":"node scripts/harvest-debt.mjs"}}\n');
    assert.match(install(used).stdout, /harvest-debt\.mjs \(no longer part of the kit, .*still in use by package\.json\)/);
    assert.ok(fs.existsSync(path.join(used, "scripts/harvest-debt.mjs")));
    assert.ok(!fs.existsSync(path.join(used, "scripts/harvest-debt.sh")), "nothing uses the wrapper");

    const wrapped = project();
    write(wrapped, ".github/workflows/debt.yml", "run: ./scripts/harvest-debt.sh\n");
    assert.equal(install(wrapped).status, 0);
    for (const file of ["scripts/harvest-debt.sh", "scripts/harvest-debt.mjs"]) assert.ok(fs.existsSync(path.join(wrapped, file)), `${file} is still used`);
  });
  test("updates the kit's rules inside a project's own AGENTS.md, and says when it can't", () => {
    const first = git(kit, "rev-list", "--max-parents=0", "HEAD").split(/\r?\n/)[0];
    const past = git(kit, "show", `${first}:AGENTS.md`);
    const [start, end] = ["<!-- agentic-workflow-kit:start -->", "<!-- agentic-workflow-kit:end -->"];
    const upgrade = (agents) => {
      const dir = repo();
      write(dir, "AGENTS.md", agents);
      const res = install(dir);
      assert.equal(res.status, 0, res.stderr);
      return { text: fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8"), out: res.stdout, again: () => install(dir) && fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8") };
    };
    const mixed = upgrade(`# Mine\n\n${start}\n${past}\n${end}\n\n# Also mine\n`);
    assert.ok(mixed.text.startsWith(`# Mine\n\n${start}\n`) && mixed.text.endsWith(`\n${end}\n\n# Also mine\n`));
    assert.match(mixed.text, /worktree\.mjs take <id>/);
    assert.equal(mixed.again(), mixed.text);
    const crlf = upgrade(`# Mine\n\n${start}\n${past}\n${end}\n`.replace(/\n/g, "\r\n")).text;
    assert.ok(/take <id>/.test(crlf) && !/[^\r]\n/.test(crlf), "keeps Windows line endings");
    assert.match(upgrade(`${past}\n`).text, /worktree\.mjs take <id>/, "an unedited file from before the manifest");
    const edited = `# Mine\n\n${start}\n${past}\nMy change\n${end}\n`;
    const kept = upgrade(edited);
    assert.equal(kept.text, edited);
    assert.match(kept.out, /Left alone[\s\S]*AGENTS\.md \(its kit rules are edited or old/);
  });
  test("keeps values in Antigravity's hooks.json that aren't hook groups", () => {
    const dir = repo();
    const mine = { description: "Team hooks", version: 1, flags: ["a"], off: null };
    write(dir, ".agents/hooks.json", JSON.stringify(mine));
    assert.equal(install(dir).status, 0);
    const { "workflow-guard": guard, ...rest } = JSON.parse(fs.readFileSync(path.join(dir, ".agents/hooks.json"), "utf8"));
    assert.ok(guard);
    assert.deepEqual(rest, mine);
  });
  test("does not write through CLAUDE.md symlink to AGENTS.md and doctor accepts symlink", { skip: isWin && "symlink needs dev mode" }, () => {
    const dir = repo();
    write(dir, "AGENTS.md", "# Project rules\n");
    fs.symlinkSync("AGENTS.md", path.join(dir, "CLAUDE.md"));
    const res = install(dir);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.lstatSync(path.join(dir, "CLAUDE.md")).isSymbolicLink(), "CLAUDE.md remains a symlink");
    assert.ok(!/^@AGENTS\.md$/m.test(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8")), "AGENTS.md must not get @AGENTS.md appended");
    const init = run(process.execPath, [path.join(dir, "scripts/init-workflow.mjs")], dir);
    assert.equal(init.status, 0, init.stdout + init.stderr);
  });
  test("never copies untracked files from a kit clone into the target", () => {
    const kitCopy = path.join(temp, "kit-clone");
    git(temp, "clone", "-q", kit, kitCopy);
    fs.copyFileSync(path.join(kit, "scripts/install.mjs"), path.join(kitCopy, "scripts/install.mjs"));
    write(kitCopy, "docs/raw/private-scratch.md", "do not copy\n");
    const dir = repo();
    const res = run(process.execPath, [path.join(kitCopy, "scripts/install.mjs"), dir], kitCopy);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(!fs.existsSync(path.join(dir, "docs/raw/private-scratch.md")));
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
    "Antigravity active read_file not matched": (d) => edit(d, ".agents/hooks.json", (s) => s.replace("|read_file", "")),
    "Antigravity legacy view_file not matched": (d) => edit(d, ".agents/hooks.json", (s) => s.replace("|view_file", "")),
    "Claude Code hooks removed": (d) => write(d, ".claude/settings.json", "{}"),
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

  test("doctor warns when template kit-only block remains outside the kit repo", () => {
    const dir = installed();
    assert.equal(inProject(dir, "init-workflow.mjs").status, 0);
    write(dir, "AGENTS.md", fs.readFileSync(path.join(kit, "AGENTS.md"), "utf8"));
    const res = inProject(dir, "doctor.mjs");
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /\[WARN\].*kit-only:start/);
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
    assert.equal(inProject(dir, "doctor.mjs").status, 0);
  });

  test("linkSkills replaces a broken symlink inside an existing .claude/skills directory", { skip: isWin && "symlink needs dev mode" }, () => {
    const dir = installed();
    fs.mkdirSync(path.join(dir, ".claude/skills"), { recursive: true });
    fs.symlinkSync("/nonexistent/broken-target", path.join(dir, ".claude/skills/ponytail-coder"));
    const setup = inProject(dir, "init-workflow.mjs");
    assert.equal(setup.status, 0, setup.stdout + setup.stderr);
  });

  test("setup removes links to skills the kit no longer has, and keeps the project's own", { skip: isWin && "symlink needs dev mode" }, () => {
    const dir = installed();
    write(dir, ".claude/skills/mine/SKILL.md", "---\nname: mine\n---\n");
    fs.symlinkSync("../../.agents/skills/context-hygiene", path.join(dir, ".claude/skills/context-hygiene"));
    fs.symlinkSync("/nonexistent/theirs", path.join(dir, ".claude/skills/theirs"));
    assert.equal(inProject(dir, "init-workflow.mjs").status, 0);
    const links = fs.readdirSync(path.join(dir, ".claude/skills"));
    assert.ok(!links.includes("context-hygiene") && links.includes("mine") && links.includes("theirs"));
  });

  test("init-workflow --protect-main exits non-zero when branch protection fails", { skip: isWin && "needs a stand-in for gh" }, () => {
    const dir = installed();
    const res = run(process.execPath, [path.join(dir, "scripts/init-workflow.mjs"), "--protect-main"], dir, {
      env: { ...fakeGh(), FAIL_API: "1" },
    });
    assert.notEqual(res.status, 0);
  });
});

describe("wiki-lint", () => {
  const page = (body = "", extra = "") => `---\ntype: overview\nstatus: active\n${extra}---\n# Page\n${body}`;
  const lint = (dir) => node("scripts/wiki-lint.mjs", [], dir);

  test("accepts inline code links, link titles, EOF frontmatter and older frontmatter keys", () => {
    const dir = repo();
    write(dir, "docs/wiki/index.md", page("- [ok.md](./ok.md)\n- [eof.md](./eof.md)\n"));
    write(dir, "docs/wiki/ok.md", page('Code: `[x](missing.md)`\nLink: [idx](./index.md "Wiki Index")\n', "verified: 2020-01-01\nstale_after: 30d\n"));
    write(dir, "docs/wiki/eof.md", "---\ntype: overview\nstatus: active\n---");
    const res = lint(dir);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /0 warning/);
  });

  test("reports broken links and sources, orphan pages and secrets", () => {
    const dir = repo();
    write(dir, "docs/wiki/index.md", page());
    write(dir, "docs/wiki/bad.md", page(`[gone](./gone.md)\n${TOKEN}\n`, 'sources: ["raw/missing.md"]\n'));
    const res = lint(dir);
    assert.equal(res.status, 1);
    for (const err of [/broken link/, /broken source/, /orphan page/, /GitHub token/]) assert.match(res.stderr, err);
  });

  test("lists raw files that no page cites, for inline, multi-line and folder sources", () => {
    const dir = repo();
    write(dir, "docs/wiki/index.md", page("[b](./b.md)\n", 'sources: ["raw/specs/one, two.md", raw/specs/plain.md]\n'));
    write(dir, "docs/wiki/b.md", page("", 'sources:\n  - "raw/specs/listed.md"\n  - raw/interviews/kickoff/\n  - ""\ntags:\n  - not-a-source\n'));
    for (const f of ["README.md", "specs/.gitkeep", "specs/one, two.md", "specs/plain.md", "specs/listed.md", "interviews/kickoff/pm.json", "interviews/kickoff.html", "specs/new.md", "interviews/kickoff-2/pm.json"]) {
      write(dir, `docs/raw/${f}`, "x\n");
    }
    const res = lint(dir);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /docs\/raw: 2 file\(s\) no wiki page cites yet: interviews\/kickoff-2\/pm\.json, specs\/new\.md\./);
  });

  test("reports todos that share an ID, and warns about ones nobody can take", () => {
    const dir = repo();
    write(dir, "docs/wiki/index.md", page("[t](./todo.md)\n"));
    write(dir, "docs/wiki/todo.md", page("- [ ] `feat/a`: One\n- [ ] `T-001` Old style\n"));
    const old = lint(dir);
    assert.equal(old.status, 0, old.stderr);
    assert.match(old.stdout, /no one can take '`T-001` Old style'/);
    write(dir, "docs/wiki/todo.md", page("- [ ] `feat/a`: One\n- [ ] `feat/a`: Two\n"));
    assert.match(lint(dir).stderr, /two todos have the ID 'feat\/a'/);
  });

  test("accepts only the documented status values", () => {
    const dir = repo();
    const withStatus = (status) => {
      write(dir, "docs/wiki/index.md", `---\ntype: index\nstatus: ${status}\n---\n# Index\n`);
      return lint(dir);
    };
    for (const status of ["draft", "active", "superseded", "deprecated", '"active"']) {
      const res = withStatus(status);
      assert.equal(res.status, 0, `${status}: ${res.stderr}`);
    }
    for (const status of ["published", "Active"]) {
      const res = withStatus(status);
      assert.equal(res.status, 1, status);
      assert.ok(res.stderr.includes(`docs/wiki/index.md: invalid status '${status}'`), res.stderr);
    }
    const blank = withStatus("");
    assert.equal(blank.status, 1);
    assert.match(blank.stderr, /missing required key 'status'/);
  });
});

describe("offline HTML templates and license", () => {
  function runTemplateScript(rel) {
    const html = fs.readFileSync(path.join(kit, rel), "utf8");
    const mainScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).at(-1);
    const elems = new Map();
    const makeEl = () => ({
      value: "", textContent: "", innerHTML: "", className: "", style: {}, dataset: {},
      classList: { toggle() {}, add() {}, remove() {}, contains: () => true },
      addEventListener() {}, setAttribute() {}, getAttribute: () => null, scrollIntoView() {}, focus() {},
      closest: () => makeEl(),
    });
    const getEl = (id) => (elems.has(id) ? elems.get(id) : (elems.set(id, makeEl()), elems.get(id)));
    const store = new Map();
    const ctx = vm.createContext({
      document: {
        getElementById: getEl,
        documentElement: makeEl(),
        activeElement: null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ click() {} }),
      },
      localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
      matchMedia: () => ({ matches: false }),
      CSS: { escape: (s) => s },
      navigator: {},
      setTimeout, clearTimeout,
      URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
      Blob: class {},
    });
    vm.runInContext(`${mainScript}\nglobalThis.__test = { state, ${rel.includes("picker") ? "payload, markdown" : "buildPayload, analyzeMerge, buildMergedMarkdown"} };`, ctx);
    return ctx.__test;
  }

  for (const rel of [
    ".agents/skills/decision-pages/resources/interview-template.html",
    ".agents/skills/decision-pages/resources/ui-picker-template.html",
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

  test("ui-picker-template exports no picked option until the user selects one", () => {
    const t = runTemplateScript(".agents/skills/decision-pages/resources/ui-picker-template.html");
    assert.equal(t.payload().picked_id, null);
    assert.equal(t.payload().picked_name, null);
    assert.match(t.markdown(), /\*None selected\*/);
    assert.ok(!t.markdown().includes("Option A"));
    t.state.picked = "B";
    assert.equal(t.payload().picked_id, "B");
    assert.match(t.markdown(), /Option B/);
  });

  test("interview-template merge preserves note-only responses, omits blank local form, and deduplicates self-imports", () => {
    const t = runTemplateScript(".agents/skills/decision-pages/resources/interview-template.html");
    const teammate = {
      schema: "agentic-exploratory-interview/v1",
      interview_id: "project-discovery-template",
      exported_at: "2026-12-27T10:00:00.000Z",
      respondent: { name: "Alex", role: "pm", role_label: "Product / Founder" },
      responses: {
        Q1: { question: "Goal", type: "single", selected_ids: [], selected_labels: [], filled_by_default: false, note: "Needs legal sign-off" },
      },
    };
    // Blank local form + 1 teammate import with note only -> Participants: 1, note preserved.
    t.state.imports = [teammate];
    const md1 = t.buildMergedMarkdown();
    assert.match(md1, /- \*\*Participants:\*\* 1\b/);
    assert.match(md1, /Notes only \(1\)/);
    assert.match(md1, /Needs legal sign-off/);

    // Fill local form and also import own exported JSON (with a different timestamp) -> still counted once.
    t.state.name = "Jordan";
    t.state.answers.Q1 = "mvp";
    const ownExport = { ...t.buildPayload(), exported_at: "2026-12-27T09:00:00.000Z" };
    t.state.imports = [ownExport, teammate];
    const md2 = t.buildMergedMarkdown();
    assert.match(md2, /- \*\*Participants:\*\* 2\b/);
    assert.match(md2, /Jordan/);
    assert.match(md2, /Needs legal sign-off/);
  });

  test("repository includes an MIT LICENSE file", () => {
    const text = fs.readFileSync(path.join(kit, "LICENSE"), "utf8");
    assert.match(text, /MIT License/);
  });
});
