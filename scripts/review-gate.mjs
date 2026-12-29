#!/usr/bin/env node
/**
 * Suggests `pr-reviewer` for a branch, from its size, the paths it touches and new `secret-guard: allow` comments. It only reports, and never blocks.
 * A review costs a lot of tokens, so the user decides whether to run one.
 * It can't see every risk: git-autopilot lists the ones that paths don't show.
 * Usage: node scripts/review-gate.mjs [base]     The base is origin's default branch unless you name one.
 */
import { spawnSync } from "node:child_process";

export const MAX_LINES = 400;

/** Files that nobody writes by hand, so their size says nothing. */
const GENERATED_RE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|go\.sum|[^/]+\.lockb?|[^/]+\.(snap|map)|[^/]+\.min\.(js|css)|[^/]+\.generated\.[^/]+)$|(^|\/)(node_modules|vendor|dist|generated|__generated__)\//i;
const DOC_RE = /^docs\/|\.(md|mdx|txt)$/i;
const TEST_RE = /(^|\/)(tests?|__tests__|specs?|e2e)\/|[._-](test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$/i;
/** Only code counts towards the size. */
const countsForSize = (file) => ![GENERATED_RE, DOC_RE, TEST_RE].some((re) => re.test(file));

/** As in secrets.mjs, but not imported: an upgrade can leave a project with an older one. */
const ALLOW_COMMENT_RE = /(?:\/\/|#|\/\*|<!--|--)\s*secret-guard:\s*allow\b/i;

/** CI, deployment, Git hooks, and the hooks and settings of any agent tool, which all keep them in a dot folder. */
const RISKY_PATH_RE = /^\.githooks\/|^\.(?!vscode\/|idea\/)[^/]+\/(hooks|settings|config)[./]|^\.github\/(workflows|actions)\/|(^|\/)(\.gitlab-ci\.ya?ml|Jenkinsfile|Dockerfile[^/]*|(docker-)?compose[^/]*\.ya?ml)$|\.(sql|tf|prisma)$/i;
/** Whole words in a path, so `auth` matches src/authMiddleware.ts but not src/authors.ts. */
const RISKY_WORDS = new Set([
  "auth", "authn", "authz", "authentication", "authorization", "oauth", "sso", "saml", "jwt", "login", "signin", "signup", "session", "sessions", "password", "passwords",
  "permission", "permissions", "rbac", "acl", "security", "crypto", "encryption", "payment", "payments", "billing", "checkout",
  "migration", "migrations", "schema", "schemas", "webhook", "webhooks", "deploy", "deployment", "terraform", "kubernetes", "k8s", "helm",
]);

export function isRisky(file) {
  if (RISKY_PATH_RE.test(file)) return true;
  if (DOC_RE.test(file) || GENERATED_RE.test(file)) return false;
  const words = file.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);
  return words.some((word) => RISKY_WORDS.has(word));
}

/** Reads `git diff --numstat -z`, where a rename puts its two paths in fields of their own. */
export function parseNumstat(text) {
  const fields = text.split("\0");
  const files = [];
  for (let i = 0; i < fields.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i]);
    if (!m) continue;
    const paths = m[3] ? [m[3]] : [fields[++i], fields[++i]];
    files.push({ paths, lines: (Number(m[1]) || 0) + (Number(m[2]) || 0) });
  }
  return files;
}

function main() {
  const git = (...args) => spawnSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true });
  const base = process.argv[2] ?? (git("symbolic-ref", "--short", "refs/remotes/origin/HEAD").stdout?.trim() || "origin/main");
  const diff = git("diff", "--numstat", "-z", "-M", "--end-of-options", `${base}...HEAD`);
  if (diff.status !== 0) {
    console.error(`ERROR: couldn't compare with ${base}: ${(diff.stderr || diff.error?.message || "").trim()}`);
    process.exit(2);
  }
  if (git("status", "--porcelain", "--untracked-files=no").stdout) console.error("Uncommitted changes aren't counted. Commit them first.");
  const files = parseNumstat(diff.stdout);
  const lines = files.filter(({ paths }) => countsForSize(paths.at(-1))).reduce((sum, file) => sum + file.lines, 0);
  const risky = files.filter(({ paths }) => paths.some(isRisky)).map(({ paths }) => paths.at(-1));

  const reasons = [];
  if (lines > MAX_LINES) reasons.push(`${lines} changed lines of code (more than ${MAX_LINES})`);
  if (risky.length) reasons.push(`risky paths: ${risky.slice(0, 5).join(", ")}${risky.length > 5 ? `, and ${risky.length - 5} more` : ""}`);
  const allowed = git("diff", "-U0", "--no-color", "--no-ext-diff", "--end-of-options", `${base}...HEAD`).stdout
    .split("\n").filter((line) => /^\+(?!\+\+ )/.test(line) && ALLOW_COMMENT_RE.test(line)).length;
  if (allowed) reasons.push(`${allowed} new secret-guard: allow comment(s), which turn off the secret check for a line`);
  if (!reasons.length) {
    console.log(`No review suggested for size or paths (${lines} changed lines of code).`);
    return;
  }
  // File names come from the pull request. A line break in one could start a GitHub Actions command.
  const message = `Review suggested: ${reasons.join("; ")}. Ask the user before running pr-reviewer.`.replace(/[\x00-\x1f\x7f]/g, "?");
  console.log(process.env.GITHUB_ACTIONS ? `::warning title=Review suggested::${message.replace(/%/g, "%25")}` : message);
}

if (process.argv[1]?.endsWith("review-gate.mjs")) main();
