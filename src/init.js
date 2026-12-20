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
 * The inline comment to copy (" # text"), or '' when there is none or it is not safe to copy:
 * in `PASSWORD=abc#def` the "comment" is really the end of the password, and an old
 * key parked in a comment (`API_KEY= # old: sk_live_...`) must not reach the example either.
 */
function safeComment(item, e) {
  if (!e.comment) return '';
  if (!e.quote) {
    const rest = item.raw.slice(e.assignPrefix.length);
    const hash = rest.indexOf('#');
    if (hash <= 0 || !/\s/.test(rest[hash - 1])) return '';
  }
  if (scanText(e.comment, { codeFile: false }).length) return '';
  return ` # ${e.comment}`;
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
      // Never copy lines we could not parse: they may hold part of a secret. Keep just `KEY=`,
      // and not even that when the "key" is not a name (e.g. a line of a pasted private key).
      const badKey = parsed.errors.some((err) => err.line === item.line && err.code === 'invalid-key');
      const m = /^(\s*(?:export\s+)?[^\s=#]+\s*=)/.exec(item.raw);
      if (m && !badKey && !item.keyMaterial) out.push(m[1]);
      continue;
    }
    const e = item.entry;
    if (seen.has(e.key)) continue; // keep the first definition only
    seen.add(e.key);
    keys++;
    const comment = safeComment(item, e);
    const unsafeComment = Boolean(e.comment) && !comment;
    if (options.keepDefaults && !unsafeComment && isSafeDefault(e.key, e.value)) {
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
