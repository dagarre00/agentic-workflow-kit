#!/usr/bin/env node
/**
 * Turns on GitHub branch protection for the default branch, then reads it back to confirm.
 * Usage: node scripts/protect-main.mjs [--check]
 *
 * Every change needs a pull request with passing checks, for admins too, and nobody can force-push or delete
 * the branch. No approval count is required: GitHub doesn't let you approve your own pull request, and pull
 * requests that agents open under your account count as yours.
 */
import { spawnSync } from "node:child_process";

// Must match the job names in .github/workflows/ci-guardrails.yml. A test checks this.
export const REQUIRED_CHECKS = ["workflow-guardrails (ubuntu-latest)", "workflow-guardrails (windows-latest)"];

export const PROTECTION = {
  required_status_checks: { strict: true, contexts: REQUIRED_CHECKS },
  enforce_admins: true,
  required_pull_request_reviews: { required_approving_review_count: 0 },
  restrictions: null,
  allow_force_pushes: false,
  allow_deletions: false,
};

function api(args, input) {
  const res = spawnSync("gh", ["api", ...args], { input, encoding: "utf8", windowsHide: true });
  if (res.error) throw new Error("the GitHub CLI (gh) isn't installed.");
  if (res.status !== 0) throw new Error((res.stderr || res.stdout).trim());
  return res.stdout ? JSON.parse(res.stdout) : null;
}

function main() {
  const repo = api(["repos/{owner}/{repo}"]);
  const url = `repos/${repo.full_name}/branches/${repo.default_branch}/protection`;
  if (!process.argv.includes("--check")) api(["-X", "PUT", url, "--input", "-"], JSON.stringify(PROTECTION));

  const live = api([url]);
  const missing = [];
  if (!live.required_pull_request_reviews) missing.push("pull requests aren't required");
  if (!live.enforce_admins?.enabled) missing.push("admins can bypass it");
  if (live.allow_force_pushes?.enabled) missing.push("force pushes are allowed");
  if (live.allow_deletions?.enabled) missing.push("the branch can be deleted");
  for (const check of REQUIRED_CHECKS) {
    if (!live.required_status_checks?.contexts?.includes(check)) missing.push(`the check '${check}' isn't required`);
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
