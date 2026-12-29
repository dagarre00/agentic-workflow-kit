#!/usr/bin/env node
/**
 * Turns on GitHub branch protection for the default branch, then reads it back to confirm.
 * Usage: node scripts/protect-main.mjs [--check]
 *
 * Every change needs a pull request with passing checks, for admins too, and nobody can force-push or delete
 * the branch. No approval count is required: GitHub doesn't let you approve your own pull request, and pull
 * requests that agents open under your account count as yours.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Must match the job names in .github/workflows/ci-guardrails.yml. A test checks this.
export const REQUIRED_CHECKS = ["workflow-guardrails (ubuntu-latest)", "workflow-guardrails (windows-latest)"];

function globToRegex(pattern) {
  let out = "^";
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === "*" && pattern[i + 1] === "*") { out += ".*"; i++; }
    else if (pattern[i] === "*") out += "[^/]*";
    else if (pattern[i] === "?") out += ".";
    else out += pattern[i].replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${out}$`);
}

function matchesPatterns(branch, patterns) {
  let matched = false;
  for (const raw of patterns) {
    const p = raw.trim().replace(/^['"]|['"]$/g, "");
    if (!p) continue;
    if (p.startsWith("!")) {
      if (globToRegex(p.slice(1)).test(branch)) matched = false;
    } else if (globToRegex(p).test(branch)) {
      matched = true;
    }
  }
  return matched;
}

/** What GitHub runs `pull_request` for when a workflow doesn't name `types`. */
const DEFAULT_PR_TYPES = ["opened", "synchronize", "reopened"];

/** `[a, b]` or a single `a`. */
const parseInlineList = (text) => text.replace(/^\[|\]$/g, "").split(",").map((s) => s.trim()).filter(Boolean);

function parseYamlList(lines, startIdx, keyIndent) {
  const line = lines[startIdx];
  const after = line.slice(line.indexOf(":") + 1).replace(/#.*$/, "").trim();
  if (after) return parseInlineList(after);
  const items = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    const cur = lines[i];
    if (!cur.trim() || cur.trim().startsWith("#")) continue;
    const indent = cur.search(/\S/);
    if (indent < keyIndent || (indent === keyIndent && !cur.trim().startsWith("-"))) break;
    const m = /^\s*-\s*(.+?)\s*$/.exec(cur.replace(/\s+#.*$/, ""));
    if (m) items.push(m[1]);
  }
  return items;
}

/**
 * True when a GitHub Actions workflow's `on.pull_request` trigger runs for every PR targeting `branch`.
 * With a `paths` filter, or without a run for new commits, some PRs would never get the required checks and could never be merged.
 */
export function ciCoversBranch(yaml, branch) {
  const lines = yaml.replace(/\r\n/g, "\n").split("\n");
  const onIdx = lines.findIndex((l) => /^on\s*:/.test(l));
  if (onIdx < 0) return false;
  const onInline = lines[onIdx].slice(lines[onIdx].indexOf(":") + 1).replace(/#.*$/, "").trim();
  if (onInline) {
    if (onInline.replace(/^['"]|['"]$/g, "") === "pull_request") return true;
    if (onInline.startsWith("[") && onInline.endsWith("]")) {
      return onInline.slice(1, -1).split(",").map((s) => s.trim().replace(/^['"]|['"]$/g, "")).includes("pull_request");
    }
    return false;
  }

  let childIndent = null;
  let prIdx = -1;
  for (let i = onIdx + 1; i < lines.length; i++) {
    const cur = lines[i];
    if (!cur.trim() || cur.trim().startsWith("#")) continue;
    const indent = cur.search(/\S/);
    if (indent === 0 && !cur.trim().startsWith("-")) break;
    childIndent ??= indent;
    if (indent !== childIndent) continue;
    const listMatch = /^\s*-\s*(.+?)\s*$/.exec(cur.replace(/\s+#.*$/, ""));
    if (listMatch) {
      if (listMatch[1].replace(/^['"]|['"]$/g, "") === "pull_request") return true;
      continue;
    }
    if (/^\s*['"]?pull_request['"]?\s*:/.test(cur)) {
      prIdx = i;
      break;
    }
  }
  if (prIdx < 0) return false;
  const prInline = lines[prIdx].slice(lines[prIdx].indexOf(":") + 1).replace(/#.*$/, "").trim();
  const filters = new Map();
  for (const [, key, value] of prInline.matchAll(/([\w-]+)\s*:\s*(\[[^\]]*\]|[^,{}]+)/g)) filters.set(key, parseInlineList(value.trim()));
  for (let i = prIdx + 1; i < lines.length; i++) {
    const cur = lines[i];
    if (!cur.trim() || cur.trim().startsWith("#")) continue;
    const indent = cur.search(/\S/);
    if (indent <= childIndent) break;
    const key = /^\s*(branches|branches-ignore|paths|paths-ignore|types)\s*:/.exec(cur)?.[1];
    if (key) filters.set(key, parseYamlList(lines, i, indent));
  }
  if (filters.has("paths") || filters.has("paths-ignore")) return false;
  if (filters.has("types") && !DEFAULT_PR_TYPES.every((type) => filters.get("types").includes(type))) return false;
  if (filters.has("branches")) return matchesPatterns(branch, filters.get("branches"));
  if (filters.has("branches-ignore")) return !matchesPatterns(branch, filters.get("branches-ignore"));
  return true;
}

function mapPrincipals(group) {
  if (!group) return undefined;
  return {
    users: (group.users ?? []).map((u) => (typeof u === "string" ? u : u.login)).filter(Boolean),
    teams: (group.teams ?? []).map((t) => (typeof t === "string" ? t : t.slug)).filter(Boolean),
    apps: (group.apps ?? []).map((a) => (typeof a === "string" ? a : a.slug)).filter(Boolean),
  };
}

/** Merges the kit's minimum branch protection with any stricter existing GitHub settings. */
export function mergeProtection(existing) {
  const checksByContext = new Map();
  for (const c of existing?.required_status_checks?.checks ?? []) {
    if (!c?.context) continue;
    checksByContext.set(c.context, {
      context: c.context,
      ...(typeof c.app_id === "number" && c.app_id >= 0 ? { app_id: c.app_id } : {}),
    });
  }
  for (const ctx of existing?.required_status_checks?.contexts ?? []) {
    if (ctx && !checksByContext.has(ctx)) checksByContext.set(ctx, { context: ctx });
  }
  for (const ctx of REQUIRED_CHECKS) {
    if (!checksByContext.has(ctx)) checksByContext.set(ctx, { context: ctx });
  }
  const checks = [...checksByContext.values()];

  const rev = existing?.required_pull_request_reviews;
  const reviews = {
    required_approving_review_count: Math.max(0, Number(rev?.required_approving_review_count ?? 0)),
    ...(rev?.dismiss_stale_reviews ? { dismiss_stale_reviews: true } : {}),
    ...(rev?.require_code_owner_reviews ? { require_code_owner_reviews: true } : {}),
    ...(rev?.require_last_push_approval ? { require_last_push_approval: true } : {}),
    ...(rev?.dismissal_restrictions ? { dismissal_restrictions: mapPrincipals(rev.dismissal_restrictions) } : {}),
    ...(rev?.bypass_pull_request_allowances ? { bypass_pull_request_allowances: mapPrincipals(rev.bypass_pull_request_allowances) } : {}),
  };

  const payload = {
    required_status_checks: { strict: true, checks },
    enforce_admins: true,
    required_pull_request_reviews: reviews,
    restrictions: existing?.restrictions ? mapPrincipals(existing.restrictions) : null,
    allow_force_pushes: false,
    allow_deletions: false,
  };
  for (const flag of ["required_linear_history", "required_conversation_resolution", "block_creations", "lock_branch", "allow_fork_syncing"]) {
    if (existing?.[flag]?.enabled) payload[flag] = true;
  }
  return payload;
}

function repoRoot() {
  const res = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", windowsHide: true });
  return res.status === 0 ? res.stdout.trim() : path.resolve(import.meta.dirname, "..");
}

function api(args, input) {
  const res = spawnSync("gh", ["api", ...args], { input, encoding: "utf8", windowsHide: true });
  if (res.error) throw new Error("the GitHub CLI (gh) isn't installed.");
  if (res.status !== 0) throw new Error((res.stderr || res.stdout).trim());
  return res.stdout ? JSON.parse(res.stdout) : null;
}

function getExistingProtection(url) {
  const res = spawnSync("gh", ["api", url], { encoding: "utf8", windowsHide: true });
  if (res.error) throw new Error("the GitHub CLI (gh) isn't installed.");
  if (res.status !== 0) {
    const msg = (res.stderr || res.stdout).trim();
    if (/404|Branch not protected/i.test(msg)) return null;
    throw new Error(msg);
  }
  return res.stdout ? JSON.parse(res.stdout) : null;
}

function main() {
  const repo = api(["repos/{owner}/{repo}"]);
  const ciPath = path.join(repoRoot(), ".github", "workflows", "ci-guardrails.yml");
  if (!fs.existsSync(ciPath)) {
    throw new Error("missing .github/workflows/ci-guardrails.yml; refusing to require checks that will never run.");
  }
  const ciYaml = fs.readFileSync(ciPath, "utf8");
  if (!ciCoversBranch(ciYaml, repo.default_branch)) {
    throw new Error(
      `.github/workflows/ci-guardrails.yml does not run on every pull request to '${repo.default_branch}'. ` +
      `Update its on.pull_request trigger to cover '${repo.default_branch}', without a paths or types filter, and push it first so pull requests aren't locked.`
    );
  }

  const url = `repos/${repo.full_name}/branches/${encodeURIComponent(repo.default_branch)}/protection`;
  if (!process.argv.includes("--check")) {
    const existing = getExistingProtection(url);
    api(["-X", "PUT", url, "--input", "-"], JSON.stringify(mergeProtection(existing)));
  }

  const live = api([url]);
  const liveContexts = new Set([
    ...(live.required_status_checks?.contexts ?? []),
    ...(live.required_status_checks?.checks?.map((c) => c.context) ?? []),
  ]);
  const missing = [];
  if (!live.required_pull_request_reviews) missing.push("pull requests aren't required");
  if (!live.enforce_admins?.enabled) missing.push("admins can bypass it");
  if (live.allow_force_pushes?.enabled) missing.push("force pushes are allowed");
  if (live.allow_deletions?.enabled) missing.push("the branch can be deleted");
  for (const check of REQUIRED_CHECKS) {
    if (!liveContexts.has(check)) missing.push(`the check '${check}' isn't required`);
  }
  if (missing.length) throw new Error(`protection is incomplete: ${missing.join("; ")}.`);
  console.log(`[ok] '${repo.default_branch}' of ${repo.full_name} is protected.`);
}

if (process.argv[1]?.endsWith("protect-main.mjs")) {
  try {
    main();
  } catch (error) {
    console.error(`NOT PROTECTED: ${error.message}`);
    if (/upgrade|HTTP 403/i.test(error.message)) {
      console.error("On GitHub Free, branch protection needs a public repository, and an account with admin rights on it.");
    }
    process.exit(1);
  }
}
