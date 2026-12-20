// A dotenv-compatible parser that keeps line numbers, comments and layout,
// so other commands can report precise problems and rewrite files faithfully.

const STRICT_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LOOSE_KEY = /^[A-Za-z0-9_.-]+$/;
const ASSIGNMENT = /^(\s*(?:export\s+)?)([^\s=#]+)(\s*)=(.*)$/;

const QUOTE_NAMES = { '"': 'double', "'": 'single', '`': 'backtick' };
const DOUBLE_QUOTE_ESCAPES = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };

/**
 * True for a line of a pasted key or certificate: base64 that ends in "=" padding. It would parse
 * as `KEY=`, but its "name" is part of a secret, so it must never be shown or copied as a key.
 * On its own it must look random; right below other lines of the same paste, any base64 counts.
 */
function isKeyMaterial(trimmed, afterKeyLine) {
  if (afterKeyLine) return /^[A-Za-z0-9+/]+={1,2}$/.test(trimmed);
  return /^[A-Za-z0-9+/]{20,}={1,2}$/.test(trimmed) && /[a-z]/.test(trimmed) && /[0-9]/.test(trimmed) &&
    /[A-Z]{2}|[+/]/.test(trimmed);
}

/** True when a comment marks the next key (or its own line) as required. */
export function isRequiredMarker(text) {
  if (!text) return false;
  return /\brequired\b/i.test(text) && !/\b(not\s+required|optional)\b/i.test(text);
}

/**
 * Parse the text of a .env file.
 * @returns {{
 *   entries: Array<{key:string,value:string,line:number,endLine:number,quote:string|null,
 *                   exported:boolean,comment:string|null,required:boolean,assignPrefix:string}>,
 *   items: Array<{type:'blank'|'comment'|'entry'|'invalid',line:number,endLine:number,raw:string,entry?:object,
 *                 keyMaterial?:boolean}>,
 *   errors: Array<{line:number,code:string,message:string,key?:string}>,
 *   warnings: Array<{line:number,code:string,message:string,key?:string}>,
 *   eol: string, trailingNewline: boolean }}
 */
export function parseEnv(input) {
  let text = String(input ?? '');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const trailingNewline = lines.length > 1 && lines[lines.length - 1] === '';
  if (trailingNewline || (lines.length === 1 && lines[0] === '')) lines.pop();

  const entries = [];
  const items = [];
  const errors = [];
  const warnings = [];
  let commentBlock = []; // comment lines directly above the current line
  let afterKeyLine = false; // the line above was part of a key or certificate pasted without quotes

  let i = 0;
  while (i < lines.length) {
    const lineNo = i + 1;
    const line = lines[i];
    const trimmed = line.trim();
    const keyMaterial = isKeyMaterial(trimmed, afterKeyLine);
    afterKeyLine = false;

    if (trimmed === '') {
      items.push({ type: 'blank', line: lineNo, endLine: lineNo, raw: line });
      commentBlock = [];
      i++;
      continue;
    }

    if (trimmed.startsWith('#')) {
      const textOnly = trimmed.replace(/^#+\s?/, '');
      items.push({ type: 'comment', line: lineNo, endLine: lineNo, raw: line, text: textOnly });
      commentBlock.push(textOnly);
      i++;
      continue;
    }

    const m = keyMaterial ? null : ASSIGNMENT.exec(line);
    if (!m) {
      const hint = keyMaterial
        ? ' (this looks like a line of a key or certificate: put a multi-line value in double quotes)'
        : /^\s*(?:export\s+)?[A-Za-z_][\w.-]*\s*:/.test(line)
          ? ' (use KEY=value, not KEY: value)'
          : '';
      errors.push({ line: lineNo, code: 'malformed-line', message: `expected KEY=value${hint}` });
      items.push({ type: 'invalid', line: lineNo, endLine: lineNo, raw: line, keyMaterial });
      afterKeyLine = keyMaterial || /^[A-Za-z0-9+/]{16,}$/.test(trimmed) || trimmed.startsWith('-----BEGIN');
      commentBlock = [];
      i++;
      continue;
    }

    const [, lead, key, spaceBeforeEq] = m;
    const assignPrefix = lead + key + spaceBeforeEq + '=';
    if (!LOOSE_KEY.test(key)) {
      errors.push({ line: lineNo, code: 'invalid-key', key, message: `"${key}" is not a valid variable name` });
      items.push({ type: 'invalid', line: lineNo, endLine: lineNo, raw: line });
      commentBlock = [];
      i++;
      continue;
    }
    if (!STRICT_KEY.test(key)) {
      warnings.push({
        line: lineNo,
        code: 'unusual-key',
        key,
        message: `${key}: names with ".", "-" or a leading digit can't be used by most shells and tools`,
      });
    }

    let rest = m[4].replace(/^[ \t]+/, '');
    let value;
    let quote = null;
    let comment = null;
    let endIndex = i;
    const first = rest[0];

    if (first === '"' || first === "'" || first === '`') {
      const result = readQuoted(lines, i, rest, first);
      if (!result.closed) {
        errors.push({
          line: lineNo,
          code: 'unterminated-quote',
          key,
          message: `${key}: the ${QUOTE_NAMES[first]} quote opened here is never closed`,
        });
        items.push({ type: 'invalid', line: lineNo, endLine: lineNo, raw: line });
        commentBlock = [];
        i++;
        continue;
      }
      quote = first;
      value = result.value;
      endIndex = result.endIndex;
      const after = result.after.trim();
      if (after.startsWith('#')) {
        comment = after.replace(/^#+\s?/, '');
      } else if (after) {
        warnings.push({
          line: endIndex + 1,
          code: 'text-after-quote',
          key,
          message: `${key}: text after the closing quote is ignored`,
        });
      }
    } else {
      const hash = rest.indexOf('#');
      let raw = rest;
      if (hash !== -1) {
        raw = rest.slice(0, hash);
        comment = rest.slice(hash + 1).replace(/^#*\s?/, '').trimEnd();
        if (hash > 0 && !/\s/.test(rest[hash - 1])) {
          warnings.push({
            line: lineNo,
            code: 'hash-in-value',
            key,
            // Never echo the value: it is often a password, and this message is printed.
            message: `${key}: "#" starts a comment, so the value is cut off at the "#". Quote the value if "#" belongs to it`,
          });
        }
      }
      value = raw.trim();
    }

    const required = isRequiredMarker(comment) || commentBlock.some(isRequiredMarker);
    const entry = {
      key,
      value,
      line: lineNo,
      endLine: endIndex + 1,
      quote,
      exported: /export\s/.test(lead),
      comment,
      required,
      assignPrefix,
    };
    entries.push(entry);
    items.push({
      type: 'entry',
      line: lineNo,
      endLine: endIndex + 1,
      raw: lines.slice(i, endIndex + 1).join('\n'),
      entry,
    });
    afterKeyLine = !quote && value.startsWith('-----BEGIN'); // KEY=-----BEGIN … without quotes
    commentBlock = [];
    i = endIndex + 1;
  }

  return { entries, items, errors, warnings, eol, trailingNewline };
}

function readQuoted(lines, startIndex, rest, quote) {
  let buf = '';
  let cur = rest;
  let pos = 1;
  let j = startIndex;
  for (;;) {
    while (pos < cur.length) {
      const ch = cur[pos];
      if (quote === '"' && ch === '\\' && pos + 1 < cur.length) {
        const next = cur[pos + 1];
        buf += next in DOUBLE_QUOTE_ESCAPES ? DOUBLE_QUOTE_ESCAPES[next] : '\\' + next;
        pos += 2;
        continue;
      }
      if (ch === quote) {
        return { closed: true, value: buf, endIndex: j, after: cur.slice(pos + 1) };
      }
      buf += ch;
      pos++;
    }
    j++;
    if (j >= lines.length) return { closed: false };
    buf += '\n';
    cur = lines[j];
    pos = 0;
  }
}

/** Map of key -> last entry with that key (the one most loaders end up using). */
export function toMap(entries) {
  const map = new Map();
  for (const e of entries) map.set(e.key, e);
  return map;
}

/** Keys defined more than once: Map key -> [entries]. */
export function duplicates(entries) {
  const seen = new Map();
  for (const e of entries) {
    if (!seen.has(e.key)) seen.set(e.key, []);
    seen.get(e.key).push(e);
  }
  return new Map([...seen].filter(([, list]) => list.length > 1));
}
