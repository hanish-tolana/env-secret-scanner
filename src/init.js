// Build a .env.example from a real .env: same keys, order and comments, no secrets.

import { parseEnv } from './parse.js';
import { isSecretName, looksRandom } from './rules.js';
import { scanText } from './textscan.js';

/** True when a value is safe to keep as a default in an example file. */
export function isSafeDefault(key, value) {
  if (value === '') return true;
  if (isSecretName(key)) return false;
  if (value.includes('\n')) return false; // multi-line values are usually keys or certificates
  if (/:\/\/[^\s/@]+:[^\s/@]+@/.test(value)) return false; // credentials inside a URL
  if (scanText(`${key}=${value}`, { codeFile: false }).length) return false;
  if (value.length >= 16 && looksRandom(value)) return false;
  return true;
}

/**
 * @param {string} text contents of the source .env
 * @param {{keepDefaults?: boolean}} [options]
 * @returns {{text: string, keys: number, kept: string[]}}
 */
export function makeExample(text, options = {}) {
  const parsed = parseEnv(text);
  const out = [];
  const kept = [];
  const seen = new Set();
  let keys = 0;

  for (const item of parsed.items) {
    if (item.type === 'blank') {
      out.push(item.raw);
      continue;
    }
    if (item.type === 'comment') {
      // Comments are copied, unless someone parked an old secret in one.
      const leaky = scanText(item.raw, { codeFile: false }).length > 0;
      out.push(leaky ? '# (comment removed by envkeeper: it contained a secret)' : item.raw);
      continue;
    }
    if (item.type === 'invalid') {
      // Never copy lines we could not parse: they may hold part of a secret.
      const m = /^(\s*(?:export\s+)?[^\s=#]+\s*=)/.exec(item.raw);
      if (m) out.push(m[1]);
      continue;
    }
    const e = item.entry;
    if (seen.has(e.key)) continue; // keep the first definition only
    seen.add(e.key);
    keys++;
    const comment = e.comment ? ` # ${e.comment}` : '';
    if (options.keepDefaults && isSafeDefault(e.key, e.value)) {
      if (e.value !== '') kept.push(e.key);
      out.push(item.raw);
    } else {
      out.push(e.assignPrefix + comment);
    }
  }

  let result = out.join(parsed.eol);
  if (parsed.trailingNewline || out.length) result += parsed.eol;
  return { text: result, keys, kept };
}
