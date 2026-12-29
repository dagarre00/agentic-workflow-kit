import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, test } from "node:test";
import { isWin, kit, node, repo, run, TOKEN, write } from "./helpers.mjs";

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
