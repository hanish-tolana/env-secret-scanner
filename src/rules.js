// Secret detection rules. Each rule finds one kind of credential on a single line.
// `re` must be global; group 1 (when present) is the secret itself.

export const ALLOW_MARK = 'envkeeper:allow';

const hasDigit = (s) => /[0-9]/.test(s);
const hasUpper = (s) => /[A-Z]/.test(s);
const hasLower = (s) => /[a-z]/.test(s);

/** Shannon entropy in bits per character. */
export function entropy(s) {
  if (!s) return 0;
  const counts = new Map();
  for (const ch of s) counts.set(ch, (counts.get(ch) || 0) + 1);
  let bits = 0;
  const n = [...s].length;
  for (const c of counts.values()) {
    const p = c / n;
    bits -= p * Math.log2(p);
  }
  return bits;
}

const PLACEHOLDER_WORDS = [
  'changeme', 'change_me', 'change-me', 'changethis', 'your', 'example', 'sample', 'dummy',
  'placeholder', 'redacted', 'replace', 'insert', 'todo', 'fixme', 'xxxx', '****', 'fake',
  'notreal', 'not-real', 'not_real', 'lorem', 'secret-here', 'key-here', 'token-here',
];
const PLACEHOLDER_EXACT = new Set([
  'password', 'passwd', 'secret', 'token', 'apikey', 'api_key', 'null', 'none', 'nil', 'undefined',
  'true', 'false', 'yes', 'no', 'empty', 'test', 'testing', 'default', 'admin', 'root', 'string',
]);

/** True for values that are obviously not a real secret (templates, references, dummies). */
export function isPlaceholder(value) {
  const v = String(value).trim();
  if (!v) return true;
  const lower = v.toLowerCase();
  if (PLACEHOLDER_EXACT.has(lower)) return true;
  if (PLACEHOLDER_WORDS.some((w) => lower.includes(w))) return true;
  if (/^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(v)) return true; // $VAR / ${VAR}
  if (/^\$\{[^}]*\}$/.test(v) || /\$\{\{.*\}\}/.test(v)) return true; // ${...}, ${{ secrets.X }}
  if (/^%[A-Za-z_][\w]*%$/.test(v)) return true; // %VAR%
  if (/^\{\{.*\}\}$/.test(v) || /^<[^>]*>$/.test(v) || /^\[[^\]]*\]$/.test(v)) return true;
  if (/^(.)\1+$/.test(v)) return true; // aaaaaaaa, 00000000
  if (/^[x*.#_-]+$/i.test(v)) return true;
  return false;
}

// ---- key name classification (used by the generic rule and by `init --keep-defaults`) ----

const SECRET_WORDS = new Set([
  'password', 'passwd', 'pwd', 'pass', 'passphrase', 'secret', 'secrets', 'token', 'tokens',
  'apikey', 'credential', 'credentials', 'privatekey', 'bearer',
]);
const KEY_QUALIFIERS = new Set([
  'api', 'private', 'access', 'secret', 'auth', 'encryption', 'signing', 'master', 'service',
  'license', 'client', 'app', 'webhook', 'session', 'jwt',
]);
const NON_SECRET_SUFFIXES = new Set([
  'url', 'uri', 'urls', 'path', 'file', 'filename', 'dir', 'name', 'names', 'id', 'ids', 'length',
  'len', 'min', 'max', 'type', 'kind', 'field', 'fields', 'label', 'hint', 'policy', 'endpoint',
  'header', 'prefix', 'suffix', 'regex', 'pattern', 'expiry', 'expires', 'expiration', 'ttl',
  'timeout', 'count', 'enabled', 'enable', 'disabled', 'required', 'env', 'var', 'version',
  'format', 'mode', 'size', 'limit', 'location', 'rotation', 'algorithm', 'algo', 'issuer',
  'audience', 'hash', 'placeholder', 'message', 'msg', 'text', 'description', 'help', 'error',
  'reset', 'confirm', 'confirmation', 'strength', 'visible', 'input', 'storage', 'store', 'manager',
  'provider', 'lifetime', 'age', 'duration', 'days', 'hours', 'minutes', 'seconds', 'ms',
]);

/** Split an identifier like `stripeApiKey`, `DB_PASSWORD`, `client-secret` into lowercase words. */
export function splitWords(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

/** True when a variable/field name suggests it holds a secret. */
export function isSecretName(name) {
  const words = splitWords(name);
  if (!words.length) return false;
  if (NON_SECRET_SUFFIXES.has(words[words.length - 1])) return false;
  for (let k = 0; k < words.length; k++) {
    const w = words[k];
    if (SECRET_WORDS.has(w)) return true;
    if (/.(?:password|passwd|secret|token)$/.test(w)) return true; // PGPASSWORD, CLIENTSECRET, AUTHTOKEN
    if (w === 'key' && k > 0 && KEY_QUALIFIERS.has(words[k - 1])) return true;
  }
  return false;
}

/** How "random" a value must look before the generic rule reports it. */
export function looksRandom(value) {
  const v = String(value);
  if (v.length < 8) return false;
  const classes = [hasLower(v), hasUpper(v), hasDigit(v), /[^A-Za-z0-9]/.test(v)].filter(Boolean).length;
  if (classes < 2 && v.length < 24) return false;
  const threshold = Math.min(3.5, 0.9 * Math.log2(v.length));
  return entropy(v) >= threshold;
}

// ---- rules ----

const nearby = (ctx, re, distance = 3) => {
  const from = Math.max(0, ctx.index - distance);
  const to = Math.min(ctx.lines.length - 1, ctx.index + distance);
  for (let i = from; i <= to; i++) if (re.test(ctx.lines[i])) return true;
  return false;
};

const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal)(:\d+)?$/i;
const DEFAULT_DB_PASSWORDS = new Set([
  'postgres', 'root', 'admin', 'password', 'pass', 'secret', 'test', 'example', 'guest', 'user',
  'mysql', 'redis', 'mongo', 'dev', 'local',
]);

export const RULES = [
  {
    id: 'private-key',
    name: 'Private key',
    re: /-----BEGIN[ A-Z0-9_-]{0,40}PRIVATE KEY(?: BLOCK)?-----/g,
    preview: (s) => s, // the header itself is not secret
  },
  {
    id: 'aws-access-key-id',
    name: 'AWS access key ID',
    re: /\b((?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16})\b/g,
  },
  {
    id: 'aws-secret-access-key',
    name: 'AWS secret access key',
    // "=" may come before the key (AWS_SECRET_ACCESS_KEY=...), but not after it (base64 padding).
    re: /(?<![A-Za-z0-9/+])([A-Za-z0-9/+]{40})(?![A-Za-z0-9/+=])/g,
    validate: (s, ctx) =>
      hasUpper(s) && hasLower(s) && hasDigit(s) && entropy(s) >= 4 &&
      nearby(ctx, /aws|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/i),
  },
  {
    id: 'github-token',
    name: 'GitHub token',
    re: /\b(gh[pousr]_[A-Za-z0-9]{36,251})\b/g,
  },
  {
    id: 'github-fine-grained-token',
    name: 'GitHub fine-grained token',
    re: /\b(github_pat_[A-Za-z0-9_]{60,255})\b/g,
  },
  {
    id: 'gitlab-token',
    name: 'GitLab personal access token',
    re: /\b(glpat-[A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/g,
  },
  {
    id: 'slack-token',
    name: 'Slack token',
    re: /\b((?:xox[abprse]|xapp)-[A-Za-z0-9-]{10,})(?![A-Za-z0-9-])/g, // xapp-: app-level tokens
  },
  {
    id: 'slack-webhook',
    name: 'Slack webhook URL',
    re: /(https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9_/]{20,})/g,
    preview: () => 'https://hooks.slack.com/…',
  },
  {
    id: 'stripe-secret-key',
    name: 'Stripe live secret key',
    re: /\b((?:sk|rk)_live_[A-Za-z0-9]{20,})\b/g,
  },
  {
    id: 'google-api-key',
    name: 'Google API key',
    re: /\b(AIza[0-9A-Za-z_-]{35})(?![0-9A-Za-z_-])/g,
  },
  {
    id: 'anthropic-api-key',
    name: 'Anthropic API key',
    re: /\b(sk-ant-[A-Za-z0-9_-]{32,})(?![A-Za-z0-9_-])/g,
  },
  {
    id: 'openai-api-key',
    name: 'OpenAI API key',
    re: /\b(sk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,})(?![A-Za-z0-9_-])/g,
    validate: (s) => hasDigit(s) && hasUpper(s) && hasLower(s),
  },
  {
    id: 'twilio-api-key',
    name: 'Twilio API key',
    re: /\b(SK[0-9a-fA-F]{32})\b/g,
    validate: (s) => hasDigit(s.slice(2)) && /[a-fA-F]/.test(s.slice(2)),
  },
  {
    id: 'twilio-auth-token',
    name: 'Twilio auth token',
    // Bounded name parts: unbounded ones backtrack for minutes on a long line of identifiers.
    re: /twilio[\w.-]{0,40}?(?:auth|token|secret)[\w.-]{0,40}['"]?\s*[:=]\s*['"]?([0-9a-f]{32})\b/gi,
  },
  {
    id: 'sendgrid-api-key',
    name: 'SendGrid API key',
    re: /\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/g,
  },
  {
    id: 'npm-token',
    name: 'npm access token',
    re: /\b(npm_[A-Za-z0-9]{36})\b/g,
  },
  {
    id: 'jwt',
    name: 'JSON Web Token',
    // Start only where a run of token characters starts, so long runs are not rescanned (quadratic).
    re: /(?<![A-Za-z0-9_-])(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g,
  },
  {
    id: 'connection-string-password',
    name: 'Password in a connection string',
    re: /\b[a-z][a-z0-9+.-]{1,20}:\/\/([^\s:@/'"`]+):([^\s@/'"`]+)@([^\s/'"`?#]+)/gi,
    group: 2,
    validate: (password, ctx) => {
      const [, user, , host] = ctx.match;
      if (password.length < 4) return false;
      if (/^[$%{<]/.test(password) || isPlaceholder(password)) return false;
      if (DEFAULT_DB_PASSWORDS.has(password.toLowerCase()) || password === user) return false;
      if (LOCAL_HOSTS.test(host)) return false;
      return true;
    },
  },
];

/** Metadata for the generic rule (it is implemented in scan.js because it parses assignments). */
export const GENERIC_RULE = {
  id: 'generic-secret',
  name: 'Hard-coded secret',
};

export function listRules() {
  return [...RULES, GENERIC_RULE].map(({ id, name }) => ({ id, name }));
}

/** Show just enough of a secret to recognise it. */
export function redact(secret) {
  const s = String(secret);
  const keep = Math.max(1, Math.min(4, Math.floor(s.length / 4)));
  return s.slice(0, keep) + '…';
}
