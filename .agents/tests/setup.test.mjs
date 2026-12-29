import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { describe, test } from "node:test";
import { ENV, fakeGh, git, isWin, kit, node, repo, run, temp, write } from "./helpers.mjs";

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
    "Antigravity grep_search not matched": (d) => edit(d, ".agents/hooks.json", (s) => s.replace("|grep_search", "")),
    "Claude Code hooks removed": (d) => write(d, ".claude/settings.json", "{}"),
    "Claude Code Grep not matched": (d) => edit(d, ".claude/settings.json", (s) => s.replace("|Grep", "")),
    "a script removed": (d) => remove(d, "scripts/run-quiet.mjs"),
    "guard broken": (d) => write(d, ".agents/hooks/lib/commands.mjs", "syntax error"),
    "secret patterns emptied": (d) => edit(d, ".agents/hooks/lib/secrets.mjs", (s) => s.replace(/const SECRET_PATTERNS = \[[\s\S]*?\n\];/, "const SECRET_PATTERNS = [];")),
    "a broken link in the wiki": (d) => fs.appendFileSync(path.join(d, "docs/wiki/todo.md"), "[gone](./gone.md)\n"),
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
    const ci = ".github/workflows/ci-guardrails.yml";
    assert.match(setup.stdout, /\[WARN\] CI doesn't run this project's tests/);
    const tested = `${dir}-tested`;
    fs.cpSync(dir, tested, { recursive: true, verbatimSymlinks: true });
    edit(tested, ci, (s) => s.replace(/echo "::warning title=CI .*"/, "npm test"));
    const ready = inProject(tested, "doctor.mjs");
    assert.equal(ready.status, 0, ready.stdout);
    assert.doesNotMatch(ready.stdout, /WARN/, "the warning goes once the step runs something else");

    const results = await Promise.all(copies.map(async ({ name, copy }) => [name, await doctor(copy)]));
    const expected = copies.map(({ name }) => [name, name === "untouched" ? 0 : 1]);
    assert.deepEqual(results, expected);
  });

  // On Windows the link is a junction, and `git add .` stages copies of the files behind it.
  test("a commit after git add . keeps the tracked skills link", () => {
    const origin = installed();
    const blob = run("git", ["hash-object", "-w", "--stdin"], origin, { input: "../.agents/skills" }).stdout.trim();
    git(origin, "add", ".");
    git(origin, "rm", "-rq", "--cached", "--ignore-unmatch", ".claude/skills");
    git(origin, "update-index", "--add", "--cacheinfo", `120000,${blob},.claude/skills`);
    git(origin, "commit", "-qm", "kit");
    const dir = `${origin}-clone`;
    git(temp, "clone", "-q", origin, dir);
    assert.equal(inProject(dir, "init-workflow.mjs").status, 0);
    for (const all of [".", "-A"]) {
      write(dir, "a.txt", `${all}\n`);
      git(dir, "add", all);
      git(dir, "commit", "-qm", "work");
      assert.equal(git(dir, "show", "--name-only", "--format="), "a.txt");
      assert.equal(git(dir, "status", "--porcelain"), "");
    }
    write(dir, ".agents/skills/pr-reviewer/SKILL.md", "---\nname: pr-reviewer\n---\nedited\n");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "edit a skill");
    assert.equal(git(dir, "show", "--name-only", "--format="), ".agents/skills/pr-reviewer/SKILL.md");
    const before = git(dir, "rev-parse", "HEAD");
    git(dir, "add", ".");
    run("git", ["commit", "-qm", "nothing"], dir);
    assert.equal(git(dir, "rev-parse", "HEAD"), before, "no empty commit");
    assert.equal(git(dir, "status", "--porcelain"), "");
    git(dir, "commit", "--amend", "-qm", "new message");

    // A merge that keeps our side stages nothing else.
    git(dir, "checkout", "-qb", "feat/theirs", "HEAD~1");
    write(dir, "a.txt", "theirs\n");
    git(dir, "commit", "-qam", "theirs");
    git(dir, "checkout", "-qb", "feat/ours", "HEAD~1");
    write(dir, "a.txt", "ours\n");
    git(dir, "commit", "-qam", "ours");
    assert.notEqual(run("git", ["merge", "feat/theirs"], dir).status, 0);
    write(dir, "a.txt", "ours\n");
    git(dir, "add", ".");
    git(dir, "commit", "-qam", "merge");
    assert.equal(git(dir, "rev-list", "--parents", "-1", "HEAD").split(" ").length, 3);
    assert.equal(git(dir, "status", "--porcelain"), "");
    assert.match(git(dir, "ls-files", "-s", ".claude/skills"), /^120000 /);
    assert.ok(fs.existsSync(path.join(dir, ".claude/skills/pr-reviewer/SKILL.md")));
  });

  // On Windows, Git follows an ignored junction and deletes the files behind it.
  test("switching to a branch that tracks the skills link keeps the files in .agents/skills", () => {
    const dir = installed();
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "kit");
    git(dir, "checkout", "-qb", "tracks");
    const blob = run("git", ["hash-object", "-w", "--stdin"], dir, { input: "../.agents/skills" }).stdout.trim();
    git(dir, "update-index", "--add", "--cacheinfo", `120000,${blob},.claude/skills`);
    git(dir, "commit", "-qm", "track the link");
    git(dir, "update-index", "--force-remove", ".claude/skills");
    git(dir, "symbolic-ref", "HEAD", "refs/heads/main");
    // What setup used to leave behind.
    fs.symlinkSync(path.join(dir, ".agents/skills"), path.join(dir, ".claude/skills"), "junction");
    fs.appendFileSync(path.join(dir, ".git/info/exclude"), ".claude/skills\n");

    for (let i = 0; i < 2; i++) assert.equal(inProject(dir, "init-workflow.mjs").status, 0, "setup can run again");
    assert.equal(git(dir, "status", "--porcelain"), "");
    const skill = path.join(dir, ".agents/skills/pr-reviewer/SKILL.md");
    fs.appendFileSync(skill, "unsaved\n");
    write(dir, ".agents/skills/mine/SKILL.md", "---\nname: mine\n---\n");
    run("git", ["checkout", "-q", "tracks"], dir);
    assert.match(fs.readFileSync(skill, "utf8"), /unsaved/);
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/mine/SKILL.md")));
  });

  test("on Windows, untracked skills are pointer files that follow the real ones", { skip: !isWin && "other systems use links" }, () => {
    const dir = installed();
    write(dir, ".claude/skills/own/SKILL.md", "---\nname: own\n---\n");
    write(dir, ".agents/skills/extra/SKILL.md", "---\nname: extra\ndescription: one\n---\nbody\n");
    const pointer = () => fs.readFileSync(path.join(dir, ".claude/skills/extra/SKILL.md"), "utf8");
    assert.equal(inProject(dir, "init-workflow.mjs").status, 0);
    assert.match(pointer(), /description: one\n---\n[\s\S]*\.agents\/skills\/extra\/SKILL\.md/);
    assert.doesNotMatch(git(dir, "status", "--porcelain", "-uall"), /\.claude\/skills\/(?!own\/)/);
    write(dir, ".agents/skills/extra/SKILL.md", "---\nname: extra\ndescription: two\n---\nbody\n");
    assert.equal(inProject(dir, "doctor.mjs").status, 1, "an outdated description must fail");
    assert.equal(inProject(dir, "init-workflow.mjs").status, 0);
    assert.match(pointer(), /description: two/);
    remove(dir, ".agents/skills/extra");
    assert.equal(inProject(dir, "init-workflow.mjs").status, 0);
    assert.deepEqual(fs.readdirSync(path.join(dir, ".claude/skills")).filter((n) => ["extra", "own"].includes(n)), ["own"]);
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
    fs.symlinkSync("/nonexistent/broken-target", path.join(dir, ".claude/skills/git-autopilot"));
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
    assert.equal(ciCoversBranch("on:\n  pull_request: { branches: [dev, main] }\n", "main"), true, "inline map");
    assert.equal(ciCoversBranch("on:\n  pull_request: { branches: [dev] }\n", "main"), false, "inline map for another branch");
    assert.equal(ciCoversBranch("on:\n  pull_request: { branches-ignore: [main] }\n", "main"), false);
    assert.equal(ciCoversBranch("on:\n  pull_request: { types: [opened] }\n", "main"), false, "new commits would get no checks");
    assert.equal(ciCoversBranch("on:\n  pull_request:\n    types: [opened, synchronize, reopened, labeled]\n", "main"), true);
    assert.equal(ciCoversBranch("on:\n  pull_request: { paths: ['src/**'] }\n", "main"), false);
    assert.equal(ciCoversBranch("on:\n  pull_request:\n    paths-ignore: ['docs/**']\n", "main"), false);
    assert.equal(ciCoversBranch("on:\n  pull_request:\n    branches: main\n", "main"), true, "a single branch without a list");
    assert.equal(ciCoversBranch("on:\n  pull_request:\n    paths: ['src/**']\n", "main"), false, "other pull requests would wait forever");
    assert.equal(ciCoversBranch("on:\n  pull_request: {}\n", "main"), true);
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
    assert.match(locked.stderr, /does not run on every pull request to 'develop'/);
    assert.ok(!fs.existsSync(sent4), "must not call PUT when CI does not cover default branch");
  });
});
