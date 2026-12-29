// Commands in the guard tests are text sent to the guard. None of them runs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { ENV, git, isWin, kit, mergeGh, node, repo, run, temp, TOKEN, write } from "./helpers.mjs";

// Made at run time so the secret check doesn't flag this file.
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
const DB_URI_AT = `post${"gres"}://adm${"in"}:Super@Pass99@db.acme.io:5432/app`;
const DB_URI = `post${"gres"}://adm${"in"}:SuperPass99@db.acme.io:5432/app`;

describe("agent guard", () => {
  const onMain = repo();
  const onBranch = repo("feat/x");
  for (const folder of ["src", "dist"]) fs.mkdirSync(path.join(onBranch, folder));
  git(onMain, "worktree", "add", "-qb", "feat/w", path.join(onMain, ".worktrees", "feat-w"));

  const ask = (payload, env = ENV) => {
    const out = node(".agents/hooks/pre_tool_use.mjs", [], path.join(kit, ".agents"), { input: JSON.stringify(payload), env }).stdout;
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
    "rm -rf .", "rm -rf ./", "rm -rf *", "rm -rf ./*", "rm -rf ..", "rm -rf -- .", "cd src && rm -rf ..", "Remove-Item -Recurse -Force .", "Remove-Item * -Recurse", "rd /s /q .",
    `cd .. && rm -rf ${path.basename(onBranch)}`, `Set-Location ..; Remove-Item -Recurse -Force ${path.basename(onBranch)}`,
    `rm -rf "${os.homedir().replace(/\\/g, "/")}"`, "cd ~ && rm -rf *", "Remove-Item * -Recurse -Exclude *.md", "rm -Recurse -Force .", "rm -fr .",
    "rm -rf .worktrees", "rm -rf .worktrees/feat-w", "rm -rf node_modules .worktrees/*",
    "rm -rf ./.git", "Remove-Item -Recurse .git", 'rmdir /s /q "D:\\"', "del /s /q D:\\*", 'Remove-Item -Recurse -Force "C:\\"',
    'Remove-Item -Path="C:\\" -Recurse', 'Remove-Item -LiteralPath:"C:\\" -Recurse',
    "Remove-Item -Recurse -Force $env:USERPROFILE", "rm -rf ~/*", "rm -rf ${HOME}", "rm -rf ${HOME}/*", "del /s /q %USERPROFILE%\\*",
    "cat .env*", "cat ./*.pem", "grep KEY .env*", "Get-Content .env*", "cp .env* /tmp", "nl .env", "sort .env", "cut -d= -f2 .env", "strings .env", "base64 .env",
    "git show HEAD:.env", "git cat-file -p HEAD~2:config/.env",
    'git commit -m @"\nx $(cat .env)\n"@', "git commit -m @'\nx\n'@; git push origin main",
    "cat ./.env", "cat -n .env", "cat -En .env", "bat -n .env", "less -n .env", "more -c .env", "Get-Content -Path:.env",
    'cat ".env.local"', "cat prod.env", "cat .envrc", "cat ~/.ssh/id_rsa", "cat ~/.ssh/id_ed25519",
    "cat cert.p12", "cat cert.pfx", "cat store.jks", "cat credentials.json", "cat ~/.npmrc",
    "cat server.key", "cat private.pem", "Get-Content .\\.env", "git add config/.env", "cat > .env <<'E'\nA=1\nE",
    "cp .env /tmp/leak", "cp other.txt .env", "rg -e foo .env", "grep -E secret .env", "rg -F secret .env",
    "Select-String -Path .env -Pattern foo", "Select-String -LiteralPath:.env -Pattern foo",
    "echo A=1 >> .env", "printf 'A=1\\n' > .env", "echo A=1 | tee .env", "Set-Content .env A=1", "Out-File -FilePath .env",
    'Out-File -InputObject "A=1" .env', "Tee-Object -Variable x .env",
    "sed -n '1p' .env", "sed -E 's/a/b/' .env", "awk '{print}' .env", "source .env", ". .env",
    'echo "$(cat .env)"', 'echo "`cat .env`"', 'X="$(cat .env)" npm start', 'echo "a $(echo "b $(cat .env)") c"', 'echo "${X:-$(cat .env)}"', 'echo "$(<.env)"',
    'echo "$(echo ")"; git push origin main)"', "cat <<E\n$(cat .env)\nE", "cat <<E\n`cat .env`\nE", 'echo "$(git checkout main)" && git commit -m x',
    "rg KEY -g .env", "rg KEY --glob='.env*'", "rg KEY -g '**/*.env*'", "rg KEY --glob '.env{,.local}'", "grep -r --include=.env KEY .", "grep -r --include '*.key' KEY .",
    "git branch -f main HEAD", "git branch --force main", "git branch -M main", "git branch -M feat/x main", "git branch -m -f main", "git branch -C main",
    "git checkout -B main", "git checkout -qB main origin/feat/x", "git switch -C main", "git switch --force-create=main feat/x",
    `echo ${TOKEN}`, `echo ${DB_URI}`, `echo ${DB_URI_AT}`, `echo ${WHSEC}`, `echo ${NPM_TOK}`, `echo ${HF_TOK}`,
    `echo ${GL_TOK}`, `echo ${OR_TOK}`, `echo ${SB_PAT}`, `echo ${SB_SEC}`, `echo ${GROQ_TOK}`, `echo ${XAI_TOK}`,
    `echo ${GOOG_OAUTH}`, `echo ${GOOG_CS}`, `echo ${SG_TOK}`, `echo ${TG_TOK}`, `echo ${SLACK_APP}`, `echo ${SLACK_HOOK}`,
    `echo ${DISCORD_HOOK}`, `echo ${AZURE_KEY}`, `echo ${AWS_SEC}`, `echo ${JWT_TOK}`, `echo '${GENERIC_KEY}'`, `echo '${NPM_AUTH}'`,
    `echo 'client${"Secret"}: "AbCdEfGh+IjKlMnOpQr=="'`, `echo 'api_${"key"}: "0123456789abcdef0123456789abcdef"'`,
    `echo "post${"gres"}://adm${"in"}:$uperSecret99@db.acme.io:5432/app"`,
  ];
  const ALLOWED_ON_BRANCH = [
    "git commit -m @'\nfix: don't push\ngit push origin main is blocked\n'@", "git commit -m @'\r\nfix: don't push\r\ngit push origin main\r\n'@", 'git commit -m @"\ndon\'t `git push origin main`\n"@',
    "git status", "git commit -m 'never run git push origin main'", "git commit -mfinal", "git commit -uno", "git commit -m -n",
    'git commit -m "docs: \\`git push origin main\\` and \\$(cat .env)"', "git commit -m \"$(cat <<'E'\nnever `git push origin main`, or \"$(cat .env)\"\nE\n)\"",
    "echo '$(cat .env)'", "cat <<'E'\n$(cat .env)\nE", "cat <<E\n\\$(cat .env)\nE", 'cd "$(git rev-parse --show-toplevel)" && git status', 'echo "$((1 + 2)) $(date)"', 'echo "$(unclosed"',
    'Write-Host "a`tb`n"', `X="$(cd ${onMain} && pwd)"; git commit -m x`,
    "rg foo -g '!{.env,.env.local}'", "rg foo -g '!**/{dist,.env}/**'", "rg --files --hidden -g '**/.env*'", "rg foo -g '*.env.ts'", "grep -r --include='*.env.d.ts' foo .",
    "gh pr create --body \"$(cat <<'PR-BODY'\nnever `git push origin main`\ngit push origin main\nPR-BODY\n)\"", "cat <<\\EOF\n$(cat .env)\nEOF",
    "rg KEY -g '.env.example'", "rg KEY --glob '!.env*'", "grep -r --include='*.ts' KEY .",
    "git branch -f feat/y main", "git branch -M feat/z", "git branch -m main-copy", "git branch feat/y main", "git fetch origin main:main", "git checkout -B feat/y origin/main", "git switch -C feat/y",
    "git push -u origin HEAD", "git push -u origin HEAD 2>&1", "git push --force-with-lease", "git push origin feat/main",
    "git push --repo=origin feat/x", "git checkout main package.json && git commit -m x", "git checkout main -- package.json && git commit -m x",
    "git clean -nd", "git restore --staged .",
    "node scripts/run-quiet.mjs tests -- node --test",
    "echo 'http://localhost:3000?email=alice@example.com'", "echo 'ws://localhost:8080#user@domain.com'",
    "echo postgres://postgres:postgres@localhost:5432/mydb", "echo postgres://postgres:p@ss@localhost:5432/mydb", "echo postgres://postgres:postgres@db/app owner@example.com", "echo postgres://postgres:postgres@127.0.0.1:5432/mydb",
    "echo 'postgres://postgres:postgres@[::1]:5432/mydb'", "echo postgres://postgres:postgres@db:5432/app",
    "echo 'postgres://$USER:$PASS@db.acme.io:5432/app'", "echo 'postgres://admin:$DB_PASSWORD@db.acme.io:5432/app'",
    "echo 'postgres://admin:%DB_PASS%@db.acme.io:5432/app'",
    "echo task-1234567890abcdef1234567890", "echo disk-1234567890abcdef1234567890", "echo mask-1234567890abcdef1234567890",
    "echo 'API_KEY=\"YOUR_API_KEY_HERE\"'", "echo 'const api_key = default_config_value'", "echo '_authToken=${NPM_TOKEN}'",
    "echo 'private_key: \"/etc/ssl/server.pem\"'", "echo 'privateKey: \"./certs/jwt-key.pem\"'",
    "echo 'signing_secret: \"keys/webhook/v1.pem\"'", "echo 'api_key: \"process.env.API_KEY\"'",
    "echo 'apiKey: \"AuthorizationHeader\"'", "echo 'clientSecret: \"OAuthClientSecret\"'",
    "cat > notes.md <<'E'\ngit push origin main\nE", "rg '\\.env' src", "rg -g '!*.pem'", "rg foo -g '!*.pem'",
    "sed 's/\\.env/x/' README.md", "awk '/\\.env/' README.md",
    "cat .env.example", "cat example.env", "cat src/config.env.ts", "cat certs/public-ca.pem", "cat ~/.ssh/id_rsa.pub",
    "cp .env.example .env", "Copy-Item -Destination .env -Path .env.example",
    "rm -rf node_modules", "rm -rf ~/tmp/build", "rm -rf dist/*", "cd dist && rm -rf *", "cd dist && rm -rf ./*", "rm -rf .worktrees/feat-w/node_modules", "rm -rf ../other", "rd /s /q dist", "cd .. && rm -rf other",
    "Remove-Item * -Include *.log -Recurse", "Remove-Item -Path . -Include *.pyc -Recurse", "Remove-Item -Path .\\* -Filter *.log", "Remove-Item .\\* -Force", "rm -Force *",
    "cat src/*.ts", "cat .env.example*", "git show HEAD:src/a.ts", "git show HEAD:.env.example", "sort names.txt",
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
    assert.equal(findSecret(`a://b:${"@".repeat(200000)}`), null);
    assert.equal(findSecret("a://b:".repeat(40000)), null);
    assert.ok(performance.now() - t0 < 1000, "findSecret must not backtrack quadratically");
  });

  test("finds a hardcoded secret by its name, in the ways that languages write it", async () => {
    const { findSecret } = await import("../hooks/lib/secrets.mjs");
    const value = "q7Zk29LmX4".concat("vB81TnRw5Yc3");
    for (const line of [
      `{"apiKey": "${value}"}`, `cfg = {'api_key': '${value}'}`, `const apiKey: string = "${value}"`, `api_key: str = "${value}"`, `apiKey := "${value}"`, `:api_key => "${value}"`,
      `stripeApiKey: "${value}"`, `DB_PASSWORD="${value}"`, `JWT_SECRET=${value}`, `"clientSecret":"${value}"`, `"aws_secret_access_key": "${value.repeat(2).slice(0, 40)}"`,
    ]) assert.ok(findSecret(line), line);
    for (const line of [
      `passwordHash: "${value}"`, `secretName: "${value}"`, `password: "correct horse battery staple 1"`, 'password: "your-password-goes-here-1"', "password: process.env.DB_PASSWORD_2",
      "const password = generateRandomPassword2(16)", "password: hashedPasswordSha256Hex,", "secret = base64EncodedClientValue;", "secret = oauth2ClientCredentials.value",
      "password = aws_secretsmanager_item2.db.arn", "secret: postgres-credentials-v2", "secret = secretsByServiceName1[0]", 'secret: "projects/1/secrets/db.json"', "JWT_SECRET=", 'type="password" name="user-password-field-1"', "password: ${{ secrets.DB_PASSWORD_1 }}",
    ]) assert.equal(findSecret(line), null, line);
    const start = performance.now();
    for (const text of ["secret", "password:", "api_key: string ", "a_".repeat(5), "secret=", "secret='"]) {
      for (const end of ["", "(", ".a"]) findSecret(text.repeat(40000) + end);
    }
    assert.ok(performance.now() - start < 1000, "stays linear on long lines");
  });

  test("a connection string passes only when every host is local or a documentation domain", async () => {
    const { findSecret } = await import("../hooks/lib/secrets.mjs");
    const found = (rest) => findSecret(["postgres:", "", rest].join("/")) !== null;
    for (const host of ["db.example.com:5432/app", "example.org", "db.example.net.", "pg.shop.example/app", "db.app.test", "db.invalid", "DB.Example.COM", "db.example.com`", "localhost, then", "localhost;x@example.com", "db:5432,cache:6379", "h1.example.com:1,h2.example.com:2/app"]) {
      assert.equal(found(`user:s3cretpw@${host}`), false, host);
    }
    for (const host of ["db.acme.io", "example.com.acme.io", "notexample.com", "db.my-example.com", "latest.io", "10.0.0.5", "db.acme.io,ops@example.com", "db.acme.io;ops@localhost", "db.acme.io,owner@localhost", "db.acme.io:5432|root@web", "db.acme.io&notify=ops@local", "localhost:1,db.acme.io", "h1.example.com:1,db.acme.io:2/app", "word@db.acme.io", "db.acme.io`", "db.${REGION}.acme.io/app", "cluster0.${ID}.mongodb.net", "cluster0.{id}.mongodb.net", "db.<region>.acme.io", "db.{{ domain }}", 'db."+domain', "db.acme.io&cc=www.example.com"]) {
      assert.equal(found(`user:s3cretpw@${host}`), true, host);
    }
  });

  test("agents may merge only where GitHub requires checks from everyone on the target branch", () => {
    const env = mergeGh();
    const merge = (command, more) => ask(HARNESSES.antigravity.shell(command, onBranch), { ...env, ...more });
    for (const c of [
      "gh pr merge", "gh pr merge 4 --merge", "gh pr merge 4 --auto --squash -b 'done'", "gh -R own/ruleset pr merge 4 -d", "gh pr merge 4 --repo=own/protected",
      "gh pr merge https://github.com/own/protected/pull/4", "gh pr merge 4 && gh pr merge 5",
    ]) assert.equal(merge(c), "allow", c);
    for (const c of [
      "gh pr merge 4 -R x/y", "gh pr merge 4 --repo x/y", "gh pr merge 4 --repo=x/y", "gh pr merge -Rx/y 4", "gh pr merge https://github.com/x/y/pull/4",
      "gh pr merge 4 -R own/bypass", "gh pr merge 9", "gh pr merge 404", "gh pr merge 4 && gh pr merge 4 -R x/y",
      "gh pr merge 4 -dR x/y", "GH_REPO=x/y gh pr merge 4", "export GH_REPO=x/y; gh pr merge 4", "gh pr merge 4 --repo own/protected --repo x/y",
      "gh pr merge 4 --admin", "gh pr merge --merge --admin=true 4", "gh api -X PUT repos/own/protected/pulls/4/merge",
    ]) assert.equal(merge(c), "deny", c);
    const start = Date.now();
    assert.equal(merge("gh pr merge 4 && gh pr merge 5 && gh pr merge 6 && gh pr merge 7", { SLOW: "1500" }), "deny", "too slow to check");
    assert.ok(Date.now() - start < 9500, "answers before the hook's 10 seconds are over");
  });

  test("the project can't be deleted from a task folder or through ~", () => {
    const [name, task] = [path.basename(onMain), path.join(onMain, ".worktrees", "feat-w")];
    const { shell } = HARNESSES.antigravity;
    assert.equal(ask(shell(`cd ../../.. && rm -rf ${name}`, task)), "deny");
    const env = { ...ENV, HOME: temp, USERPROFILE: temp };
    for (const c of [`rm -rf ~/${name}`, `rm -rf $HOME/${name}`]) assert.equal(ask(shell(c, onMain), env), "deny", c);
    assert.equal(ask(shell("rm -rf ~/other", onMain), env), "allow");
  });

  test("a Git Bash path after cd or -C is understood on Windows", { skip: !isWin && "Windows paths" }, () => {
    const bash = onMain.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);
    for (const c of [`cd ${bash} && git commit -m x`, `git -C ${bash} commit -m x`]) assert.equal(ask(HARNESSES.antigravity.shell(c, onBranch)), "deny", c);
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

  test("a branch may be renamed to main while there is no main", () => {
    const dir = repo("feat/first");
    git(dir, "branch", "-D", "main");
    assert.equal(ask(HARNESSES.antigravity.shell("git branch -M main", dir)), "allow");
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
    assert.equal(agy("grep_search", { SearchPath: "/p/.env", Query: "KEY" }), "deny");
    assert.equal(agy("grep_search", { SearchPath: "/p", Query: "KEY", Includes: ["*.ts", ".env*"] }), "deny");
    assert.equal(agy("grep_search", { SearchPath: "/p/src", Query: "\\.env", Includes: ["*.ts"] }), "allow");
    // Claude / Codex tools
    assert.equal(other("MultiEdit", { file_path: "a.js", edits: [{ old_string: "a", new_string: TOKEN }] }), "deny");
    assert.equal(other("NotebookEdit", { notebook_path: "nb.ipynb", new_source: WHSEC }), "deny");
    for (const glob of [".env*", "**/.env.local", "*.pem", "*.ts .env", "*.ts,.env", "{.env,.env.local}", "*.{pem,key}", "**/*.{ts,env}", ".{env,envrc}", ".env.{example,local}", "{a,b}".repeat(30) + ".env"]) {
      assert.equal(other("Grep", { pattern: ".", glob }), "deny", glob);
    }
    for (const glob of ["*.ts", "!.env*", "*.ts,!.env", "*.{ts,tsx}", ".env.example", ".env.{example,sample}", "{a,b}".repeat(30)]) {
      assert.equal(other("Grep", { pattern: ".", glob }), "none", glob);
    }
    assert.equal(other("Grep", { pattern: ".", path: "/p/.env.local" }), "deny");
    assert.equal(other("Grep", { pattern: "\\.env", path: "/p/src" }), "none", "searching for the name");
    assert.equal(other("Grep", { pattern: "x", path: "/p/package-lock.json" }), "none", "searching generated files is fine");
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
    for (const tool of ["NotebookEdit", "Grep"]) assert.ok(new RegExp(`^(?:${claudeSettings.hooks.PreToolUse[0].matcher})$`).test(tool), tool);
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
  test("finds a token in a file that replaces a tracked link", () => {
    const dir = repo();
    const stage = (mode, text) => {
      const blob = run("git", ["hash-object", "-w", "--stdin"], dir, { input: text }).stdout.trim();
      git(dir, "update-index", "--add", "--cacheinfo", `${mode},${blob},config`);
    };
    stage("120000", "README.md");
    git(dir, "commit", "-qm", "link");
    stage("100644", `token=${TOKEN}\n`);
    assert.match(scan(dir).stderr, /config:1: .*GitHub token/);
    git(dir, "commit", "-qm", "file");
    assert.equal(scan(dir, "HEAD~1...HEAD").status, 1);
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
        "      - PROD_TEMPLATE=postgres://$USER:$PASS@prod.acme.io:5432/app",
        `      - TEST_FIXTURE=${DB_URI} # secret-guard: allow`,
      ].join("\n") + "\n"
    );
    git(dir, "add", ".");
    assert.equal(scan(dir).status, 0);
  });
  test("fails when it can't read the change", () => assert.equal(scan(repo(), "no-such-ref...HEAD").status, 2));
});
