// Find secrets in a piece of text. Pure JavaScript with no Node.js imports, so the same
// code runs in the CLI and in the browser playground on the website.

import { ALLOW_MARK, GENERIC_RULE, RULES, isPlaceholder, isProse, isSecretName, looksRandom, redact } from './rules.js';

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
  '.clj', '.groovy', '.pl', '.pm', '.pyi', '.ps1', '.psm1', '.tf', '.tfvars', '.hcl', '.graphql', '.gql',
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

// Template values such as ghp_xxxxxxxx… or AWS's documented AKIA…EXAMPLE key, not real secrets.
const isTemplateToken = (s) => /(.)\1{7}/.test(s) || s.includes('EXAMPLE');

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
    // Characters already reported on this line. A flag per character instead of a list of spans:
    // checking a list made a long minified line with thousands of matches take minutes.
    let covered = null;
    const overlaps = (start, end) => {
      if (covered) for (let k = start; k < end; k++) if (covered[k]) return true;
      return false;
    };
    const add = (rule, secret, start, preview) => {
      (covered ??= new Uint8Array(line.length)).fill(1, start, start + secret.length);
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
        // (Key material is full of runs like AAAAAAAA, so the template check skips private keys.)
        if (rule.id !== 'private-key' && isTemplateToken(secret)) continue;
        if (overlaps(start, start + secret.length)) continue;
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
      if (isPlaceholder(value) || isProse(value) || !looksRandom(value)) continue;
      const start = a.indices[valueGroup][0];
      if (overlaps(start, start + value.length)) continue;
      add(GENERIC_RULE, value, start);
    }
  }
  return findings;
}
