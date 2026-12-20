// A small code editor: a transparent <textarea> on top of a highlighted copy of its text.
// The highlighting functions are pure (no DOM) so the explainer video's build script can reuse them.

import { esc } from './term.js';

const SLASH_COMMENT = /\.(m?js|cjs|jsx|tsx?|mts|cts|go|java|kts?|scala|cs|swift|rs|c|h|cc|cpp|hpp|php|dart|groovy|vue|svelte)$/i;
const JS_WORDS = new Set(['const', 'let', 'var', 'export', 'import', 'from', 'return', 'new', 'default', 'function', 'await', 'async', 'if', 'else']);

/** Comment style for a file name: '//' for C-like languages, '#' for the rest. */
export const commentFor = (name) => (SLASH_COMMENT.test(String(name)) ? '//' : '#');

function fill(cls, from, to, name) {
  for (let i = from; i < to && i < cls.length; i++) cls[i] = name;
}

/** .env syntax: comments, export, KEY, =, values, quoted values, inline comments. */
function tokenizeEnv(line, cls) {
  const lead = line.length - line.trimStart().length;
  if (line.trimStart().startsWith('#')) return fill(cls, lead, line.length, 'tk-c');
  const m = /^(\s*)(export\s+)?([^\s=#]+)(\s*)=(.*)$/.exec(line);
  if (!m) return;
  let p = m[1].length;
  if (m[2]) {
    fill(cls, p, p + m[2].length, 'tk-x');
    p += m[2].length;
  }
  fill(cls, p, p + m[3].length, 'tk-k');
  p += m[3].length + m[4].length;
  fill(cls, p, p + 1, 'tk-o');
  p += 1;
  const rest = m[5];
  const v = p + (rest.length - rest.trimStart().length);
  const q = line[v];
  if (q === '"' || q === "'" || q === '`') {
    let end = v + 1;
    while (end < line.length && !(line[end] === q && line[end - 1] !== '\\')) end++;
    fill(cls, v, end + 1, 'tk-s');
    const hash = line.indexOf('#', end + 1);
    if (hash !== -1) fill(cls, hash, line.length, 'tk-c');
    return;
  }
  const hash = line.indexOf('#', p);
  fill(cls, p, hash === -1 ? line.length : hash, 'tk-v');
  if (hash !== -1) fill(cls, hash, line.length, 'tk-c');
}

/** Source code, shell and YAML: strings, comments, numbers, keys and a few keywords. */
function tokenizeCode(line, cls, comment) {
  const key = /^(\s*(?:-\s+)?(?:export\s+)?)([A-Za-z_$][\w$.-]*)(\s*)(:(?=\s|$)|=)/.exec(line);
  if (key) fill(cls, key[1].length, key[1].length + key[2].length, 'tk-k');
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < line.length && line[j] !== ch) j += line[j] === '\\' ? 2 : 1;
      fill(cls, i, j + 1, 'tk-s');
      i = j + 1;
      continue;
    }
    const isComment = comment === '//' ? line.startsWith('//', i) : ch === '#' && (i === 0 || /\s/.test(line[i - 1]));
    if (isComment) {
      fill(cls, i, line.length, 'tk-c');
      break;
    }
    if (/[0-9]/.test(ch) && (i === 0 || /[\s:=(,[]/.test(line[i - 1]))) {
      let j = i;
      while (j < line.length && /[0-9.]/.test(line[j])) j++;
      if (j === line.length || /[\s,;)\]}]/.test(line[j])) fill(cls, i, j, 'tk-n');
      i = j;
      continue;
    }
    if (comment === '//' && /[a-z]/.test(ch) && (i === 0 || /[^\w$.]/.test(line[i - 1]))) {
      let j = i;
      while (j < line.length && /\w/.test(line[j])) j++;
      if (JS_WORDS.has(line.slice(i, j))) fill(cls, i, j, 'tk-x');
      i = j;
      continue;
    }
    i++;
  }
}

/**
 * Highlight one line. spans: [{start, end}] character ranges to mark as a secret.
 * syntax: 'env' or 'code'; name picks the comment style for code.
 */
export function highlightLine(line, { syntax = 'env', name = '', spans = [] } = {}) {
  if (!line) return '';
  const cls = new Array(line.length).fill('');
  if (syntax === 'env') tokenizeEnv(line, cls);
  else tokenizeCode(line, cls, commentFor(name));
  const secret = new Array(line.length).fill(false);
  for (const s of spans) for (let k = Math.max(0, s.start); k < Math.min(s.end, line.length); k++) secret[k] = true;
  let out = '';
  let i = 0;
  while (i < line.length) {
    let j = i + 1;
    while (j < line.length && cls[j] === cls[i] && secret[j] === secret[i]) j++;
    const c = [cls[i], secret[i] ? 'tk-secret' : ''].filter(Boolean).join(' ');
    const text = esc(line.slice(i, j));
    out += c ? `<span class="${c}">${text}</span>` : text;
    i = j;
  }
  return out;
}

/** Where a secret ends, given where it starts (a finding's column): at the next separator. */
export function secretEnd(line, start) {
  let end = start;
  while (end < line.length && !/[\s'"`,;)\]}@>]/.test(line[end])) end++;
  return Math.max(end, start + 1);
}

/** Full highlighted HTML for a text: one block per line, with optional line marks. */
export function highlightText(text, { syntax, name, marks = new Map(), spans = [], flash = 0 } = {}) {
  return String(text)
    .split('\n')
    .map((line, i) => {
      const n = i + 1;
      const mark = marks.get(n);
      const cls = `ln${mark ? ` m-${mark}` : ''}${flash === n ? ' flash' : ''}`;
      const body = highlightLine(line, { syntax, name, spans: spans.filter((s) => s.line === n) });
      return `<span class="${cls}">${body || ' '}</span>`;
    })
    .join('');
}

const ICON_X =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';

export class Editor {
  /**
   * @param {HTMLElement} root  element with data-name, data-syntax, optional data-readonly / data-rename
   * @param {{onInput?: () => void, onRename?: (name: string) => void, onRemove?: () => void, placeholder?: string}} options
   */
  constructor(root, { onInput, onRename, onRemove, placeholder = '' } = {}) {
    this.root = root;
    this.syntax = root.dataset.syntax || 'env';
    this.name = root.dataset.name || '';
    this.readOnly = root.dataset.readonly === 'true';
    this.rename = root.dataset.rename === 'true';
    this.marks = new Map();
    this.spans = [];
    this.flash = 0;
    this.onInput = onInput;

    root.innerHTML = `
      <div class="code-head">
        ${this.rename ? '<input class="code-file-input" type="text" spellcheck="false" autocomplete="off" aria-label="File name">' : '<span class="code-file"></span>'}
        <span class="code-meta"></span>
        ${onRemove ? `<button class="btn icon sm plain code-remove" type="button" aria-label="Remove this file">${ICON_X}</button>` : ''}
      </div>
      <div class="code-body">
        <div class="code-gutter" aria-hidden="true"><div class="code-gutter-inner"></div></div>
        <div class="code-area">
          <pre class="code-hl" aria-hidden="true"></pre>
          <textarea spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" wrap="off"></textarea>
        </div>
      </div>
      ${this.readOnly ? '' : '<div class="code-drop" aria-hidden="true">Drop a file to load it</div>'}`;

    this.ta = root.querySelector('textarea');
    this.hl = root.querySelector('.code-hl');
    this.gutter = root.querySelector('.code-gutter-inner');
    this.meta = root.querySelector('.code-meta');
    this.fileEl = root.querySelector('.code-file, .code-file-input');
    this.ta.placeholder = placeholder;
    this.ta.readOnly = this.readOnly;
    this.setName(this.name);

    this.ta.addEventListener('input', () => {
      this.render();
      this.onInput?.();
    });
    this.ta.addEventListener('scroll', () => this.syncScroll(), { passive: true });
    if (this.rename) {
      this.fileEl.addEventListener('input', () => {
        this.name = this.fileEl.value;
        this.ta.setAttribute('aria-label', `Contents of ${this.name || 'the file'}`);
        this.render();
        onRename?.(this.name);
      });
    }
    root.querySelector('.code-remove')?.addEventListener('click', () => onRemove());
    if (!this.readOnly) this.enableDrop();
  }

  get value() {
    return this.ta.value;
  }

  set value(text) {
    this.ta.value = text;
    this.ta.scrollTop = 0;
    this.ta.scrollLeft = 0;
    this.render();
  }

  setName(name) {
    this.name = name;
    if (this.rename) this.fileEl.value = name;
    else this.fileEl.textContent = name;
    this.ta.setAttribute('aria-label', `Contents of ${name || 'the file'}`);
  }

  setMarks(marks = new Map(), spans = []) {
    this.marks = marks;
    this.spans = spans;
    this.render();
  }

  render() {
    const text = this.ta.value;
    this.hl.innerHTML = highlightText(text, { syntax: this.syntax, name: this.name, marks: this.marks, spans: this.spans, flash: this.flash });
    const count = text.split('\n').length;
    let gutter = '';
    for (let n = 1; n <= count; n++) {
      const mark = this.marks.get(n);
      gutter += mark ? `<span class="m-${mark}">${n}</span>` : `<span>${n}</span>`;
    }
    this.gutter.innerHTML = gutter;
    const lines = text === '' ? 0 : count - (text.endsWith('\n') ? 1 : 0);
    this.meta.textContent = lines ? `${lines} line${lines === 1 ? '' : 's'}` : this.readOnly ? '' : 'empty';
    this.syncScroll();
  }

  syncScroll() {
    const { scrollTop: t, scrollLeft: l } = this.ta;
    this.hl.style.transform = `translate(${-l}px, ${-t}px)`;
    this.gutter.style.transform = `translateY(${-t}px)`;
  }

  /** Select a line, scroll it into view and flash it. */
  focusLine(n) {
    const lines = this.ta.value.split('\n');
    const line = Math.min(Math.max(1, n), lines.length);
    let start = 0;
    for (let i = 0; i < line - 1; i++) start += lines[i].length + 1;
    const lh = parseFloat(getComputedStyle(this.root).getPropertyValue('--lh')) || 21;
    this.ta.focus({ preventScroll: true });
    this.ta.setSelectionRange(start, start + lines[line - 1].length);
    this.ta.scrollTop = Math.max(0, (line - 1) * lh - this.ta.clientHeight / 2 + lh);
    this.root.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    this.flash = line;
    this.render();
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.flash = 0;
      this.render();
    }, 1500);
  }

  enableDrop() {
    const root = this.root;
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    root.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      root.classList.add('dropping');
    });
    root.addEventListener('dragleave', (e) => {
      if (!(e.relatedTarget instanceof Node && root.contains(e.relatedTarget))) root.classList.remove('dropping');
    });
    root.addEventListener('drop', async (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      root.classList.remove('dropping');
      const file = e.dataTransfer.files[0];
      if (file) root.dispatchEvent(new CustomEvent('editor-file', { detail: file }));
    });
  }
}
