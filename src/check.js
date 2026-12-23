// Compare a .env file with its .env.example.

import { duplicates, parseEnv, toMap } from './parse.js';
import { scanText } from './textscan.js';

/**
 * @param {{envText:string|null, exampleText:string|null, envPath:string, examplePath:string}} input
 *   Pass null for a file that does not exist.
 * @returns {{errors: Issue[], warnings: Issue[], keys: number}}
 * @typedef {{level:'error'|'warning', code:string, file:string, line?:number, key?:string, message:string}} Issue
 */
export function checkEnv({ envText, exampleText, envPath = '.env', examplePath = '.env.example' }) {
  const issues = [];
  const push = (level, code, file, line, key, message) =>
    issues.push({ level, code, file, ...(line ? { line } : {}), ...(key ? { key } : {}), message });

  if (exampleText == null) {
    push('error', 'example-missing', examplePath, 0, null,
      `${examplePath} not found. Create one from your .env with: hushpoint init`);
  }
  if (envText == null) {
    push('error', 'env-missing', envPath, 0, null,
      `${envPath} not found. Copy ${examplePath} to ${envPath} and fill in the values`);
  }

  const env = envText == null ? null : parseEnv(envText);
  const example = exampleText == null ? null : parseEnv(exampleText);

  for (const [parsed, file] of [[env, envPath], [example, examplePath]]) {
    if (!parsed) continue;
    for (const e of parsed.errors) push('error', e.code, file, e.line, e.key, e.message);
    for (const w of parsed.warnings) push('warning', w.code, file, w.line, w.key, w.message);
    for (const [key, list] of duplicates(parsed.entries)) {
      const lines = list.map((e) => e.line);
      push('warning', 'duplicate-key', file, lines[lines.length - 1], key,
        `${key} is defined ${list.length} times (lines ${lines.join(', ')}); only one value will be used`);
    }
  }

  if (example) {
    // An example file is committed to git, so it must not hold real secrets.
    for (const f of scanText(exampleText, { path: examplePath, codeFile: false })) {
      push('error', 'secret-in-example', examplePath, f.line, null,
        `looks like a real secret (${f.description}: ${f.preview}); example files are committed, so use a placeholder`);
    }
  }

  let keys = 0;
  if (env && example) {
    const envMap = toMap(env.entries);
    const exampleMap = toMap(example.entries);
    keys = exampleMap.size;
    for (const [key, ex] of exampleMap) {
      const actual = envMap.get(key);
      if (!actual) {
        push('error', 'missing-key', envPath, 0, key,
          `${key} is missing (documented in ${examplePath}:${ex.line})`);
      } else if (ex.required && actual.value === '') {
        push('error', 'empty-required', envPath, actual.line, key,
          `${key} is required but empty`);
      }
    }
    for (const [key, actual] of envMap) {
      if (!exampleMap.has(key)) {
        push('warning', 'undocumented-key', envPath, actual.line, key,
          `${key} is not documented in ${examplePath}`);
      }
    }
  }

  const order = (i) => (i.level === 'error' ? 0 : 1);
  issues.sort((a, b) => order(a) - order(b) || a.file.localeCompare(b.file) || (a.line || 0) - (b.line || 0));
  return {
    errors: issues.filter((i) => i.level === 'error'),
    warnings: issues.filter((i) => i.level === 'warning'),
    keys,
  };
}
