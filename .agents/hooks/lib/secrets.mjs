/** Single source of truth for secret detection: used by the agent hook, the Git pre-commit hook, CI and wiki-lint. */
import path from "node:path";

const SECRET_PATTERNS = [
  [/gh[opsur]_[A-Za-z0-9]{20,}/, "GitHub token"],
  [/github_pat_[A-Za-z0-9_]{20,}/, "GitHub fine-grained token"],
  [/sk-ant-[A-Za-z0-9_-]{20,}/, "Anthropic API key"],
  [/sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{24,}/, "OpenAI API key"],
  [/sk-[A-Za-z0-9]{24,}/, "API secret key (sk-...)"],
  [/[sr]k_live_[A-Za-z0-9]{16,}/, "Stripe live key"],
  [/A(?:KIA|SIA)[0-9A-Z]{16}/, "AWS access key ID"],
  [/AIza[0-9A-Za-z_-]{35}/, "Google API key"],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, "private key"],
];

// inventory.md documents secret names, so any value there is a mistake.
const INVENTORY_PATTERNS = [
  [/(?:api[_-]?key|secret|token|password|private[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9/+_=-]{16,}/i, "secret value"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@<]+:[^\s@/<]+@/i, "connection string containing a password"],
];

const toPosix = (p) => String(p || "").replace(/\\/g, "/");

/** Returns a label such as "GitHub token", or null. */
export function findSecret(text, filePath = "") {
  const patterns = toPosix(filePath).endsWith("deployment/inventory.md")
    ? [...SECRET_PATTERNS, ...INVENTORY_PATTERNS]
    : SECRET_PATTERNS;
  return patterns.find(([re]) => re.test(text))?.[1] ?? null;
}

export function isEnvFile(filePath) {
  const name = path.posix.basename(toPosix(filePath)).toLowerCase();
  return (name === ".env" || name.startsWith(".env.")) && !/^\.env\.(example|template|sample)$/.test(name);
}

export function isSecretFile(filePath) {
  return isEnvFile(filePath) || /\.(pem|key)$/i.test(toPosix(filePath));
}
