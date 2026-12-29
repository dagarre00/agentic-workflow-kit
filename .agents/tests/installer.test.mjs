import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { git, isWin, kit, node, repo, run, temp, write } from "./helpers.mjs";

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
    assert.ok(fs.existsSync(path.join(dir, ".agents/skills/wiki-maintainer/resources/decisions/_template.md")));
    assert.ok(!fs.existsSync(path.join(dir, "docs/wiki/decisions")), "pages without content wait until there is some");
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
      permissions: { deny: ["Read(./.env)", "Read(./.env.*)", "Bash(gh pr merge *)", "Read(./my-secret)"] },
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
    assert.ok(!claude.permissions.deny.includes("Bash(gh pr merge *)"), "the guard decides about merges");
    write(dir, ".claude/settings.json", JSON.stringify({ ...claude, permissions: { deny: ["Bash(gh pr merge *)"] } }));
    assert.equal(node("scripts/install.mjs", [dir], kit).status, 0);
    assert.ok(JSON.parse(read(".claude/settings.json")).permissions.deny.includes("Bash(gh pr merge *)"), "a rule the project added back stays");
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
    const old = { reminder: "// old reminder\n", skill: "---\nname: context-hygiene\n---\n", picker: "---\nname: ui-option-picker\n---\n", coder: "---\nname: ponytail-coder\n---\n", harvest: "// old harvester\n" };
    const hash = (text) => `sha256:${crypto.createHash("sha256").update(text).digest("hex")}`;
    const reminder = (prefix) => ({ type: "command", command: `node ${prefix}hooks/context_watchdog.mjs`, timeout: 5 });
    function oldProject() {
      const dir = repo();
      write(dir, ".agents/hooks/context_watchdog.mjs", old.reminder);
      write(dir, ".agents/skills/context-hygiene/SKILL.md", old.skill);
      write(dir, ".agents/skills/ponytail-coder/SKILL.md", old.coder);
      write(dir, "AGENTS.md", "# My rules\n");
      write(dir, ".agents/skills/ui-option-picker/SKILL.md", old.picker);
      write(dir, ".agents/skills/ui-option-picker/my-notes.md", "mine\n");
      write(dir, ".agents/skills/my-skill/SKILL.md", "---\nname: my-skill\n---\n");
      write(dir, "scripts/harvest-debt.mjs", old.harvest);
      write(dir, "scripts/mine.mjs", "// mine\n");
      write(dir, "docs/wiki/index.md", "---\ntype: index\nstatus: active\n---\n[log](./log.md)\n");
      write(dir, "docs/wiki/log.md", "---\ntype: log\nstatus: active\n---\n");
      write(dir, ".agents/kit-manifest.json", JSON.stringify({ schema: 1, files: {
        ".agents/hooks/context_watchdog.mjs": hash(old.reminder), ".agents/skills/context-hygiene/SKILL.md": hash(old.skill),
        ".agents/skills/ponytail-coder/SKILL.md": hash(old.coder), ".agents/skills/ui-option-picker/SKILL.md": hash(old.picker), "scripts/harvest-debt.mjs": hash(old.harvest),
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
    for (const f of [".agents/hooks/context_watchdog.mjs", ".agents/skills/context-hygiene", ".agents/skills/ponytail-coder", "scripts/harvest-debt.mjs"]) assert.ok(!has(dir, f), f);
    for (const f of [".agents/skills/ui-option-picker/SKILL.md", ".agents/skills/ui-option-picker/my-notes.md", ".agents/skills/my-skill/SKILL.md", "scripts/mine.mjs", "docs/wiki/log.md", "README.md"]) assert.ok(has(dir, f), f);
    assert.ok(!has(dir, "docs/wiki/todo.md"), "an upgrade adds no wiki pages");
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
  test("the guard and review-gate still work after an upgrade that keeps a project's own, older secrets.mjs", () => {
    const dir = repo("feat/x");
    const file = ".agents/hooks/lib/secrets.mjs";
    const mine = `${git(kit, "show", `9b3e24a:${file}`)}\n// our own token pattern\n`;
    write(dir, file, mine);
    assert.match(install(dir).stdout, /Left alone[\s\S]*lib\/secrets\.mjs/);
    assert.equal(fs.readFileSync(path.join(dir, file), "utf8"), mine);
    const ask = (command) => run(process.execPath, [path.join(dir, ".agents/hooks/pre_tool_use.mjs")], dir, { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir }) }).stdout;
    assert.match(ask("git push origin main"), /"deny"/);
    assert.match(ask("rg KEY -g .env"), /"deny"/);
    const gate = run(process.execPath, [path.join(dir, "scripts/review-gate.mjs"), "main"], dir);
    assert.equal(gate.status, 0, gate.stderr);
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
