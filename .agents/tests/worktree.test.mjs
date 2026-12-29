import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { describe, test } from "node:test";
import { ENV, fakeGh, git, isWin, kit, node, repo, run, temp, write } from "./helpers.mjs";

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

  test("cleanup doesn't list the files behind a tracked skills link, but lists new ones", () => {
    const dir = repo();
    write(dir, ".agents/skills/one/SKILL.md", "---\nname: one\n---\n");
    git(dir, "add", ".");
    const blob = run("git", ["hash-object", "-w", "--stdin"], dir, { input: "../.agents/skills" }).stdout.trim();
    git(dir, "update-index", "--add", "--cacheinfo", `120000,${blob},.claude/skills`);
    git(dir, "commit", "-qm", "skills");
    git(temp, "clone", "-q", "--bare", dir, `${dir}.git`);
    git(dir, "remote", "add", "origin", `${dir}.git`);
    const cli = (...args) => node("scripts/worktree.mjs", args, dir);
    assert.equal(cli("new", "feat/x").status, 0);
    assert.ok(fs.existsSync(path.join(dir, ".worktrees/feat-x/.claude/skills/one/SKILL.md")), "the link works");
    write(dir, ".worktrees/feat-x/.agents/skills/one/new.md", "new\n");
    const res = cli("cleanup", "feat/x");
    assert.equal(res.status, 1);
    assert.match(res.stderr, /\?\? \.agents\/skills\/one\/new\.md/);
    assert.doesNotMatch(res.stderr, /\.claude\/skills/);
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
