/** Single source of truth for secret detection: used by the agent hook, the Git pre-commit hook, CI and wiki-lint. */

/** A reviewed false positive: turns off the check for its line. */
export const ALLOW_COMMENT_RE = /(?:\/\/|#|\/\*|<!--|--)\s*secret-guard:\s*allow\b/i;

const SECRET_PATTERNS = [
  [/(?<![A-Za-z0-9_])gh[opsur]_[A-Za-z0-9]{20,}/, "GitHub token"],
  [/(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{20,}/, "GitHub fine-grained token"],
  [/(?<![A-Za-z0-9_])gl(?:pat|ptt|rt|dt|cbt)-[A-Za-z0-9_-]{20,}/, "GitLab token"],
  [/(?<![A-Za-z0-9_])sk-ant-[A-Za-z0-9_-]{20,}/, "Anthropic API key"],
  [/(?<![A-Za-z0-9_])sk-or-(?:v1-)?[A-Za-z0-9_-]{24,}/, "OpenRouter API key"],
  [/(?<![A-Za-z0-9_])sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{24,}/, "OpenAI API key"],
  [/(?<![A-Za-z0-9-])sk-[A-Za-z0-9]{24,}/, "API secret key (sk-...)"],
  [/(?<![A-Za-z0-9_])[sr]k_live_[A-Za-z0-9]{16,}/, "Stripe live key"],
  [/(?<![A-Za-z0-9_])whsec_[A-Za-z0-9]{24,}/, "Stripe webhook secret"],
  [/(?<![A-Za-z0-9_])npm_[A-Za-z0-9]{30,}/, "npm token"],
  [/(?:^|[\s/:])_authToken\s*=\s*(?!\$\{?[\w]+\}?)(?![<"'{}])[^\s'"]{8,}/, "npm auth token"],
  [/(?<![A-Za-z0-9_])hf_[A-Za-z0-9]{24,}/, "HuggingFace token"],
  [/(?<![A-Za-z0-9_])sbp_[a-f0-9]{40}\b/, "Supabase access token"],
  [/(?<![A-Za-z0-9_])sb_secret_[A-Za-z0-9_-]{20,}/, "Supabase secret key"],
  [/(?<![A-Za-z0-9_])gsk_[A-Za-z0-9]{24,}/, "Groq API key"],
  [/(?<![A-Za-z0-9_])xai-[A-Za-z0-9]{24,}/, "xAI API key"],
  [/(?<![A-Za-z0-9_])A(?:KIA|SIA)[0-9A-Z]{16}\b/, "AWS access key ID"],
  [/(?:aws_secret_access_key|aws_secret_key|secret_access_key)['"]?\s*[:=]\s*['"]?[A-Za-z0-9/+=]{40}['"]?(?![A-Za-z0-9/+=])/i, "AWS secret access key"],
  [/(?<![A-Za-z0-9_])AIza[0-9A-Za-z_-]{35}\b/, "Google API key"],
  [/(?<![A-Za-z0-9_])ya29\.[0-9A-Za-z_-]{20,}/, "Google OAuth access token"],
  [/(?<![A-Za-z0-9_])GOCSPX-[A-Za-z0-9_-]{20,}/, "Google OAuth client secret"],
  [/(?<![A-Za-z0-9_])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{20,}/, "SendGrid API key"],
  [/(?<![A-Za-z0-9_])\d{8,12}:AA[A-Za-z0-9_-]{33}\b/, "Telegram bot token"],
  [/(?<![A-Za-z0-9_])xox[baprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/(?<![A-Za-z0-9_])xapp-\d-[A-Za-z0-9-]{20,}/, "Slack app token"],
  [/https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{20,}/, "Slack webhook URL"],
  [/https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{50,}/, "Discord webhook URL"],
  [/(?<![A-Za-z0-9_])AccountKey=[A-Za-z0-9+/]{40,}={0,2}/, "Azure storage account key"],
  [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "JSON Web Token"],
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, "private key"],
];

// inventory.md documents secret names, so any value there is a mistake.
const INVENTORY_PATTERNS = [
  [/(?:api[_-]?key|secret|token|password|private[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9/+_=-]{16,}/i, "secret value"],
];

// A password can contain an unescaped @, so the host starts after the last one.
const CONN_STRING_RE = /\b[a-z][a-z0-9+.-]{0,30}:\/\/([^\s:/@?#<>"'{}]*):([^\s/?#<>"'{}]+)@([^\s/?#@<>"'{}]+)/gi;
// Matches the end of a name, so `stripeApiKey`, `DB_PASSWORD` and `JWT_SECRET` count, but `passwordHash` and `secretName` don't.
const SECRET_NAME = "(?:(?:api|secret|private)[_-]?key|(?:access|auth)[_-]?token|secret|password|passwd)";
// `=`, `:`, `:=` or `=>`, after the closing quote of a JSON key or a type such as `: string`.
const ASSIGN = "['\"]?\\s*(?::\\s*(?:string|str)\\s*)?(?:=>|:=|[:=])\\s*";
// Without quotes, the last group is what follows the value: code such as `(`, `[` or `.name`. The match takes it in instead of
// looking ahead, because a match that fails after a long value makes every later name in it start again.
const VALUE = "(?:(['\"])([A-Za-z0-9/+_.=-]{16,})\\1(?![A-Za-z0-9/+_=-])|([A-Za-z0-9/+_=-]{20,})([(\\[]|\\.[A-Za-z_])?)";
const GENERIC_ASSIGN_RE = new RegExp(SECRET_NAME + ASSIGN + VALUE, "gi");
const PLACEHOLDER_RES = [
  /your[_-]|replace[_-]?me|change[_-]?me|placeholder|example|sample|redacted|dummy|fake|mock|insert[_-]|enter[_-]/i,
  /^(?:your|my|replace|change|test[_-]|xxx+|000+|111+|aaa+)/i,
];
const PATH_OR_REF_RES = [
  /^(?:\.\.?\/|\/|~\/)/, // a path
  /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/, // code, such as process.env.API_KEY
  /\.(?:pem|key|crt|cer|pub|p12|pfx|jks|json|ya?ml|toml|ini|env|txt|conf|cfg|js|ts|py|sh)$/i, // a file name
];
const NOT_A_VALUE_RES = [...PLACEHOLDER_RES, ...PATH_OR_REF_RES];

// Domains set aside for documentation and tests (RFC 2606), so no real server is on one.
const RESERVED_HOST_RE = /^(?:[\w-]+\.)*(?:example\.(?:com|net|org)|example|test|invalid)\.?$/;

/** True for a host on this machine or in a documentation example. */
function isHarmlessHost(hostPort) {
  const end = hostPort.indexOf("]");
  // Drops closing punctuation only: in `db.${REGION}.acme.io` the text ends at `db.$`, which must not pass as `db`.
  const host = (hostPort.startsWith("[") && end > 0 ? hostPort.slice(1, end) : hostPort.split(":")[0]).toLowerCase().replace(/[)\]`*_!]+$/, "");
  return (
    RESERVED_HOST_RE.test(host) ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host === "host.docker.internal" ||
    /^[a-z0-9][a-z0-9_-]*$/.test(host) // single-word compose/dev service name (no dot)
  );
}

function isVarRef(user, pass) {
  return (
    /^\$(?:[A-Z][A-Z0-9_]*|env:[A-Za-z_][A-Za-z0-9_]*)$/.test(pass) ||
    (/^\$[A-Za-z_][A-Za-z0-9_]*$/.test(user) && /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(pass)) ||
    /^%[A-Za-z_][A-Za-z0-9_]*%$/.test(pass) ||
    /^\$\([^)]+\)$/.test(pass)
  );
}

function hasSecretConnectionString(line) {
  if (!line.includes("://")) return false;
  CONN_STRING_RE.lastIndex = 0;
  for (const [, user, pass, hostPort] of line.matchAll(CONN_STRING_RE)) {
    // The @ may belong to the password or to text after the URL, so every part that could be a host has to be harmless.
    const hosts = [...pass.split("@").slice(1), hostPort].flatMap((part) => part.split(/[,;|]/)).filter(Boolean);
    if (!hosts.every(isHarmlessHost) && !isVarRef(user, pass)) return true;
  }
  return false;
}

/** True for names written without quotes, such as `hashedPasswordSha256Hex` or `postgres-credentials-v2`. */
function isMadeOfWords(val) {
  if (/[bcdfghjklmnpqrstvwxz]{5}/i.test(val)) return false; // rare in words, and common in random text
  const parts = val.split(/[-_]|(?<=[a-z0-9])(?=[A-Z])|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/);
  return parts.every((part) => /^(?:v|\d{1,3}|[A-Z]{0,3}[a-z]{2,}|[A-Z]{2,})$/.test(part)) && parts.filter((part) => /\d/.test(part)).length <= 2;
}

function hasGenericSecret(line) {
  GENERIC_ASSIGN_RE.lastIndex = 0;
  for (const [, quote, qVal, uVal, next] of line.matchAll(GENERIC_ASSIGN_RE)) {
    const val = qVal || uVal;
    if (!quote && ((next && /^[A-Za-z_]\w*$/.test(val)) || isMadeOfWords(val))) continue;
    if (NOT_A_VALUE_RES.some((re) => re.test(val)) || new Set(val).size < 6) continue;
    const hasAlphaNum = /[A-Za-z]/.test(val) && /\d/.test(val);
    const hasMixedCase = /[a-z]/.test(val) && /[A-Z]/.test(val);
    if (quote ? hasAlphaNum || /^[a-f0-9]{24,}$/i.test(val) || (hasMixedCase && /[+/=]/.test(val)) : hasAlphaNum) {
      return true;
    }
  }
  return false;
}

const toPosix = (p) => String(p || "").replace(/\\/g, "/");

export function isEnvTemplate(filePath) {
  const base = toPosix(filePath).split("/").filter(Boolean).pop()?.toLowerCase() ?? "";
  return (
    /^\.env\.(example|template|sample)$/.test(base) ||
    /(?:^|\.)(?:example|template|sample)\.env$/.test(base) ||
    /^\.envrc\.(example|template|sample)$/.test(base)
  );
}

const isEnvSegment = (seg) => {
  const name = seg.toLowerCase();
  if (name === ".env" || name === ".envrc") return true;
  if (name.startsWith(".env.")) return !/^\.env\.(example|template|sample)$/.test(name);
  if (name.endsWith(".env")) return !/(?:^|\.)(?:example|template|sample)\.env$/.test(name);
  if (name.startsWith(".envrc.")) return !/^\.envrc\.(example|template|sample)$/.test(name);
  return false;
};

const SECRET_BASENAMES = new Set(["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa", "credentials.json", ".netrc", ".pypirc"]);

function isPublicPem(base) {
  return (
    /\.pem$/i.test(base) &&
    /(?:^|[-_.])(?:ca|cacert|ca-?bundle|ca-?cert|root-?ca|public|pub|pubkey|truststore)(?:[-_.]|\.pem$)/i.test(base) &&
    !/priv|secret|(?:^|[-_.])key(?:[-_.]|\.pem$)/i.test(base)
  );
}

const HOME_NPMRC_RE =
  /(?:^~|^\$HOME|^\$\{HOME\}|^\$env:USERPROFILE|^%USERPROFILE%|^\/(?:home|Users)\/[^/]+|^\/root|^[A-Za-z]:\/Users\/[^/]+)\/\.npmrc$/i;

/** Returns a label such as "GitHub token", or null. */
export function findSecret(text, filePath = "") {
  const isInventory = toPosix(filePath).endsWith("deployment/inventory.md");
  const patterns = isInventory ? [...SECRET_PATTERNS, ...INVENTORY_PATTERNS] : SECRET_PATTERNS;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!isInventory && ALLOW_COMMENT_RE.test(line)) continue;
    const hit = patterns.find(([re]) => re.test(line))?.[1];
    if (hit) return hit;
    if (hasSecretConnectionString(line)) return "connection string containing a password";
    if (!isInventory && hasGenericSecret(line)) return "hardcoded API key or secret";
  }
  return null;
}

export function isEnvFile(filePath) {
  return toPosix(filePath).split("/").filter(Boolean).some(isEnvSegment);
}

export function isSecretFile(filePath) {
  const posix = toPosix(filePath);
  const base = posix.split("/").filter(Boolean).pop()?.toLowerCase() ?? "";
  return (
    isEnvFile(posix) ||
    SECRET_BASENAMES.has(base) ||
    /\.(key|p12|pfx|jks)$/i.test(base) ||
    (base.endsWith(".pem") && !isPublicPem(base)) ||
    HOME_NPMRC_RE.test(posix)
  );
}
