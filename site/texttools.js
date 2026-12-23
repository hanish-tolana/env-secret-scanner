// Text tools: the pure rules (no DOM), so Node tests can check them.
// Compare two texts, clean up lines, change case, count, find and replace. Nothing leaves the page.

/** Splits text into lines on any kind of line ending. A final line break does not add an empty line. */
export function toLines(text) {
  if (text === '') return [];
  const lines = text.split(/\r\n|\r|\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// ---------------------------------------------------------------- compare

/**
 * Line-by-line difference (Myers' algorithm). Returns rows in reading order:
 * { type: 'same' | 'removed' | 'added', text, a (line number in the first text), b (in the second) }.
 * opts.ignoreCase and opts.ignoreSpace compare loosely but always show the text as written.
 */
export function diffLines(textA, textB, opts = {}) {
  const A = toLines(textA);
  const B = toLines(textB);
  const key = (s) => {
    let k = s;
    if (opts.ignoreSpace) k = k.trim().replace(/\s+/g, ' ');
    if (opts.ignoreCase) k = k.toLowerCase();
    return k;
  };
  const a = A.map(key);
  const b = B.map(key);

  // Shared start and end are cheap to skip and make big, mostly-equal texts fast.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const rows = [];
  for (let i = 0; i < start; i++) rows.push({ type: 'same', text: B[i], a: i + 1, b: i + 1 });
  for (const step of myers(a.slice(start, endA), b.slice(start, endB), opts.maxEdits ?? 6000)) {
    if (step.type === 'same') rows.push({ type: 'same', text: B[start + step.b], a: start + step.a + 1, b: start + step.b + 1 });
    else if (step.type === 'removed') rows.push({ type: 'removed', text: A[start + step.a], a: start + step.a + 1, b: null });
    else rows.push({ type: 'added', text: B[start + step.b], a: null, b: start + step.b + 1 });
  }
  for (let i = endA, j = endB; i < a.length; i++, j++) rows.push({ type: 'same', text: B[j], a: i + 1, b: j + 1 });
  return rows;
}

function myers(a, b, maxEdits) {
  const n = a.length;
  const m = b.length;
  if (!n) return b.map((_, j) => ({ type: 'added', b: j }));
  if (!m) return a.map((_, i) => ({ type: 'removed', a: i }));
  const max = n + m;
  const limit = Math.min(max, maxEdits);
  const offset = limit + 1;
  let v = new Int32Array(2 * limit + 3);
  const trace = [];
  let found = -1;
  outer: for (let d = 0; d <= limit; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break outer;
      }
    }
  }
  if (found < 0) {
    // The texts differ too much to line up in reasonable time: show one block out, one block in.
    return [...a.map((_, i) => ({ type: 'removed', a: i })), ...b.map((_, j) => ({ type: 'added', b: j }))];
  }
  const steps = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    v = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? k + 1 : k - 1;
    const prevX = v[offset + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) steps.push({ type: 'same', a: --x, b: --y });
    if (x === prevX) steps.push({ type: 'added', b: --y });
    else steps.push({ type: 'removed', a: --x });
  }
  while (x > 0 && y > 0) steps.push({ type: 'same', a: --x, b: --y });
  return steps.reverse();
}

export function diffStats(rows) {
  const s = { same: 0, added: 0, removed: 0 };
  for (const r of rows) s[r.type]++;
  return { ...s, identical: s.added === 0 && s.removed === 0 };
}

// ---------------------------------------------------------------- lines

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Cleans a list of lines. opts: trim, removeEmpty, dedupe, dedupeIgnoreCase,
 * sort ('none' | 'az' | 'za' | 'short' | 'long'), reverse, number.
 * Returns { text, before, after, removed }.
 */
export function cleanLines(text, opts = {}) {
  const before = toLines(text);
  let lines = before.slice();
  if (opts.trim) lines = lines.map((l) => l.trim());
  if (opts.removeEmpty) lines = lines.filter((l) => l.trim() !== '');
  if (opts.dedupe) {
    const seen = new Set();
    lines = lines.filter((l) => {
      const k = opts.dedupeIgnoreCase ? l.toLowerCase() : l;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  if (opts.sort === 'az') lines.sort(collator.compare);
  else if (opts.sort === 'za') lines.sort((x, y) => collator.compare(y, x));
  else if (opts.sort === 'short') lines.sort((x, y) => x.length - y.length || collator.compare(x, y));
  else if (opts.sort === 'long') lines.sort((x, y) => y.length - x.length || collator.compare(x, y));
  if (opts.reverse) lines.reverse();
  const kept = lines.length;
  if (opts.number) {
    const width = String(lines.length).length;
    lines = lines.map((l, i) => `${String(i + 1).padStart(width, ' ')}. ${l}`);
  }
  return { text: lines.join('\n'), before: before.length, after: kept, removed: before.length - kept };
}

// ---------------------------------------------------------------- case

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu;
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

/** Words for programmer-style names: "helloWorld-foo_bar" -> hello, World, foo, bar. */
function nameWords(text) {
  return text
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .match(/[\p{L}\p{N}]+/gu) || [];
}

const perLine = (text, fn) => text.split(/(\r\n|\r|\n)/).map((part, i) => (i % 2 ? part : fn(part))).join('');

export const CASES = {
  upper: (t) => t.toUpperCase(),
  lower: (t) => t.toLowerCase(),
  title: (t) => t.replace(WORD, cap),
  sentence: (t) => t.toLowerCase().replace(/(^|[.!?…]\s+|\n\s*)(\p{L})/gu, (_, lead, ch) => lead + ch.toUpperCase()),
  camel: (t) => perLine(t, (l) => nameWords(l).map((w, i) => (i ? cap(w) : w.toLowerCase())).join('')),
  pascal: (t) => perLine(t, (l) => nameWords(l).map(cap).join('')),
  snake: (t) => perLine(t, (l) => nameWords(l).map((w) => w.toLowerCase()).join('_')),
  kebab: (t) => perLine(t, (l) => nameWords(l).map((w) => w.toLowerCase()).join('-')),
  constant: (t) => perLine(t, (l) => nameWords(l).map((w) => w.toUpperCase()).join('_')),
};

export function changeCase(text, style) {
  const fn = CASES[style];
  return fn ? fn(text) : text;
}

// ---------------------------------------------------------------- count

/** Counts for a text. Reading time assumes 230 words a minute, speaking time 140. */
export function countText(text) {
  const words = (text.match(WORD) || []).length;
  const characters = [...text].length;
  const noSpaces = [...text.replace(/\s/g, '')].length;
  const lines = toLines(text).length;
  const sentences = (text.match(/[^.!?…\s][^.!?…]*(?:[.!?…]+|$)/g) || []).filter((s) => /[\p{L}\p{N}]/u.test(s)).length;
  const paragraphs = text.split(/(?:\r\n|\r|\n)\s*(?:\r\n|\r|\n)/).filter((p) => p.trim() !== '').length;
  const bytes = new TextEncoder().encode(text).length;
  return {
    words,
    characters,
    noSpaces,
    lines,
    sentences,
    paragraphs,
    bytes,
    readSeconds: Math.round((words / 230) * 60),
    speakSeconds: Math.round((words / 140) * 60),
  };
}

export function duration(seconds) {
  if (seconds < 60) return `${seconds} sec`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s ? `${m} min ${s} sec` : `${m} min`;
}

/** The most used words, longest-running ties in alphabetical order. Skips one-letter words. */
export function topWords(text, limit = 8) {
  const counts = new Map();
  for (const w of text.toLowerCase().match(WORD) || []) {
    if ([...w].length < 2) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((x, y) => y[1] - x[1] || collator.compare(x[0], y[0]))
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

// ---------------------------------------------------------------- find and replace

/**
 * Replaces every match. opts: regex (treat `find` as a regular expression), matchCase, wholeWord.
 * Returns { text, count } or { error } when the regular expression is not valid.
 */
export function findReplace(text, find, replacement, opts = {}) {
  if (find === '') return { text, count: 0 };
  let source = opts.regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (opts.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  let re;
  try {
    re = new RegExp(source, `gu${opts.matchCase ? '' : 'i'}`);
  } catch (err) {
    return { error: String(err.message || err).split(': ').pop() };
  }
  let count = 0;
  // Plain text replaces literally: "$1" in the replacement means those two characters.
  const out = opts.regex
    ? text.replace(re, (...args) => {
        count++;
        const groups = args.slice(1, typeof args[args.length - 1] === 'object' ? -3 : -2);
        return replacement.replace(/\$(\$|&|\d{1,2})/g, (m, g) => (g === '$' ? '$' : g === '&' ? args[0] : (groups[Number(g) - 1] ?? (Number(g) <= groups.length ? '' : m))));
      })
    : text.replace(re, () => {
        count++;
        return replacement;
      });
  return { text: out, count };
}
