// Find secrets in a piece of text. Pure JavaScript with no Node.js imports, so the same
// code runs in the CLI and in the browser playground on the website.

import { ALLOW_MARK, GENERIC_RULE, RULES, isPlaceholder, isSecretName, looksRandom, redact } from './rules.js';

const basename = (p) => String(p).split(/[\\/]/).pop();
const extname = (p) => {
  const base = basename(p);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot) : '';
};

// Files where an unquoted value after `name =` is code, not a literal (e.g. `token = req.body.token`).
const CODE_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.vue', '.svelte', '.py', '.rb',
  '.go', '.java', '.kt', '.kts', '.scala', '.cs', '.fs', '.php', '.rs', '.swift', '.c', '.h',
  '.cc', '.cpp', '.hpp', '.m', '.mm', '.dart', '.lua', '.r', '.jl', '.ex', '.exs', '.erl',
  '.clj', '.groovy', '.pl', '.pm',
]);

export function isCodeFile(filePath) {
  return CODE_EXTENSIONS.has(extname(filePath).toLowerCase());
}

/** `.env`, `.env.local`, `.env.<anything>.local` - files that should never be committed. */
export function isPrivateEnvFile(filePath) {
  const base = basename(filePath);
  return base === '.env' || base === '.env.local' || /^\.env\..+\.local$/.test(base);
}

// name <sep> value, where sep is =, :, :=, => and the value may be quoted.
const ASSIGNMENT_RE =
  /(?<![\w$.-])([A-Za-z_$][\w$.-]*)(['"]?\]?)\s*(?::=|=>|=|:)\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`\n$]*)`|([^\s'"`,;#)\]}]+))/dg;

// The same rules, compiled with the `d` flag so we know exactly where each secret starts.
const COMPILED_RULES = RULES.map((rule) => ({
  ...rule,
  re: new RegExp(rule.re.source, rule.re.flags.includes('d') ? rule.re.flags : rule.re.flags + 'd'),
}));

function overlaps(spans, start, end) {
  return spans.some(([s, e]) => start < e && end > s);
}

/**
 * Scan text for secrets.
 * @param {string} text
 * @param {{path?: string, codeFile?: boolean}} [options]
 * @returns {Array<{rule:string,description:string,path:string,line:number,column:number,preview:string}>}
 */
export function scanText(text, options = {}) {
  const filePath = options.path || '';
  const codeFile = options.codeFile ?? isCodeFile(filePath);
  const lines = String(text).split(/\r\n?|\n/); // same line breaks as parse.js, old Mac "\r" included
  const findings = [];

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line || line.includes(ALLOW_MARK)) continue;
    const spans = [];
    const add = (rule, secret, start, preview) => {
      spans.push([start, start + secret.length]);
      findings.push({
        rule: rule.id,
        description: rule.name,
        path: filePath,
        line: index + 1,
        column: start + 1,
        preview: preview ?? redact(secret),
      });
    };

    for (const rule of COMPILED_RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(line))) {
        if (m[0].length === 0) {
          rule.re.lastIndex++;
          continue;
        }
        const group = m[rule.group ?? 1] !== undefined ? rule.group ?? 1 : 0;
        const secret = m[group];
        const start = m.indices[group][0];
        if (rule.validate && !rule.validate(secret, { lines, index, match: m })) continue;
        if (overlaps(spans, start, start + secret.length)) continue;
        add(rule, secret, start, rule.preview ? rule.preview(secret) : undefined);
      }
    }

    ASSIGNMENT_RE.lastIndex = 0;
    let a;
    while ((a = ASSIGNMENT_RE.exec(line))) {
      const valueGroup = [3, 4, 5, 6].find((g) => a[g] !== undefined);
      if (valueGroup === undefined) continue;
      const value = a[valueGroup];
      if (valueGroup === 6 && codeFile) continue;
      if (!isSecretName(a[1])) continue;
      if (isPlaceholder(value) || !looksRandom(value)) continue;
      const start = a.indices[valueGroup][0];
      if (overlaps(spans, start, start + value.length)) continue;
      add(GENERIC_RULE, value, start);
    }
  }
  return findings;
}
