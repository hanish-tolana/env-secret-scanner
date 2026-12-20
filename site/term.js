// Turning envkeeper's terminal and JSON output into HTML. Pure functions (no DOM), so the
// explainer video's build script can use them in Node.js too.

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const FG = { 31: 'red', 32: 'green', 33: 'yellow', 36: 'cyan', 90: 'gray' };

/** Convert the ANSI colours envkeeper's palette() emits (one line at a time) into spans. */
export function ansiToHtml(text) {
  const st = { bold: false, dim: false, fg: null };
  const re = /\x1b\[(\d+)m/g;
  let out = '';
  let last = 0;
  const flush = (s) => {
    if (!s) return;
    const cls = [st.bold && 'a-b', st.dim && 'a-d', st.fg && `a-${st.fg}`].filter(Boolean).join(' ');
    out += cls ? `<span class="${cls}">${esc(s)}</span>` : esc(s);
  };
  let m;
  while ((m = re.exec(text))) {
    flush(text.slice(last, m.index));
    last = re.lastIndex;
    const n = Number(m[1]);
    if (n === 1) st.bold = true;
    else if (n === 2) st.dim = true;
    else if (n === 22) st.bold = st.dim = false;
    else if (n === 39) st.fg = null;
    else if (FG[n]) st.fg = FG[n];
  }
  flush(text.slice(last));
  return out;
}

/** Multi-line ANSI text to HTML, one <div class="t-line"> per line. */
export function ansiLines(text) {
  return String(text)
    .replace(/\n$/, '')
    .split('\n')
    .map((l) => `<div class="t-line">${ansiToHtml(l) || ' '}</div>`);
}

/** Pretty JSON with coloured keys, strings, numbers and literals. */
export function jsonToHtml(value) {
  const src = JSON.stringify(value, null, 2);
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(last, m.index));
    last = re.lastIndex;
    if (m[1]) out += `<span class="${m[2] ? 'j-k' : 'j-s'}">${esc(m[1])}</span>${m[2] || ''}`;
    else if (m[3]) out += `<span class="j-l">${m[3]}</span>`;
    else out += `<span class="j-n">${m[4]}</span>`;
  }
  return out + esc(src.slice(last));
}
