// The text tools page. The rules live in texttools.js; this file only wires them to the page.
// Nothing is saved and nothing is sent anywhere.

import { capsule, haptic, initFx, initSegmented } from './fx.js';
import { diffLines, diffStats, cleanLines, changeCase, countText, duration, topWords, findReplace } from './texttools.js';

initFx();
document.documentElement.classList.remove('no-js');

const $ = (id) => document.getElementById(id);
const tt = $('tt');
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const debounce = (fn, ms = 120) => {
  let timer = 0;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
};

// ---------------------------------------------------------------- tabs

const SINGLE = ['lines', 'case', 'count', 'replace'];
let tool = 'compare';

function showTool(next) {
  tool = next;
  tt.dataset.tool = next;
  $('panel-compare').hidden = next !== 'compare';
  $('panel-single').hidden = next === 'compare';
  for (const name of SINGLE) $(`panel-${name}`).hidden = name !== next;
  $('out-wrap').hidden = next === 'count';
  if (next === 'compare') runCompare();
  else runSingle();
  if (history.replaceState) history.replaceState(null, '', `#${next}`);
}

initSegmented($('tt-tabs'), (value) => showTool(value));

// ---------------------------------------------------------------- compare

const SAMPLE_A = `Shopping list
2 apples
1 loaf of bread
milk
6 eggs
coffee`;
const SAMPLE_B = `Shopping list
4 apples
1 loaf of bread
oat milk
6 eggs
coffee
dark chocolate`;

const MAX_ROWS = 4000;

function runCompare() {
  const a = $('cmp-a').value;
  const b = $('cmp-b').value;
  const out = $('cmp-out');
  out.replaceChildren();
  $('cmp-chips').hidden = true;
  if (a === '' && b === '') {
    $('cmp-summary').textContent = 'Paste two texts to see what changed.';
    return;
  }
  const rows = diffLines(a, b, { ignoreCase: $('cmp-case').checked, ignoreSpace: $('cmp-space').checked });
  const s = diffStats(rows);
  $('cmp-summary').textContent = s.identical
    ? rows.length
      ? 'The two texts are identical.'
      : 'Both texts are empty.'
    : `${plural(s.added + s.removed, 'line')} differ.`;
  $('cmp-chips').hidden = s.identical;
  $('cmp-added').textContent = `+ ${s.added.toLocaleString()} added`;
  $('cmp-removed').textContent = `− ${s.removed.toLocaleString()} removed`;
  $('cmp-same').textContent = `${s.same.toLocaleString()} unchanged`;
  if (s.identical) return;

  const onlyChanges = $('cmp-only').checked;
  const frag = document.createDocumentFragment();
  let shown = 0;
  let skipped = 0;
  const flushSkipped = () => {
    if (!skipped) return;
    const li = document.createElement('li');
    li.className = 'diff-gap';
    li.textContent = `${plural(skipped, 'unchanged line')} hidden`;
    frag.append(li);
    skipped = 0;
  };
  for (const r of rows) {
    if (onlyChanges && r.type === 'same') {
      skipped++;
      continue;
    }
    if (shown >= MAX_ROWS) break;
    flushSkipped();
    const li = document.createElement('li');
    li.className = `diff-row ${r.type}`;
    const na = document.createElement('span');
    na.className = 'diff-num';
    na.textContent = r.a ?? '';
    const nb = document.createElement('span');
    nb.className = 'diff-num';
    nb.textContent = r.b ?? '';
    const mark = document.createElement('span');
    mark.className = 'diff-mark';
    mark.textContent = r.type === 'added' ? '+' : r.type === 'removed' ? '−' : '';
    const text = document.createElement('span');
    text.className = 'diff-text';
    text.textContent = r.text === '' ? ' ' : r.text;
    const label = document.createElement('span');
    label.className = 'visually-hidden';
    label.textContent = r.type === 'added' ? 'Added: ' : r.type === 'removed' ? 'Removed: ' : '';
    li.append(na, nb, mark, label, text);
    frag.append(li);
    shown++;
  }
  flushSkipped();
  if (shown >= MAX_ROWS) {
    const li = document.createElement('li');
    li.className = 'diff-gap';
    li.textContent = `Showing the first ${MAX_ROWS.toLocaleString()} lines. Turn on “Show only what changed” to see more.`;
    frag.append(li);
  }
  out.append(frag);
}

const compareSoon = debounce(runCompare, 160);
for (const id of ['cmp-a', 'cmp-b']) $(id).addEventListener('input', compareSoon);
for (const id of ['cmp-case', 'cmp-space', 'cmp-only']) $(id).addEventListener('change', runCompare);
$('cmp-sample').addEventListener('click', () => {
  $('cmp-a').value = SAMPLE_A;
  $('cmp-b').value = SAMPLE_B;
  runCompare();
});
$('cmp-swap').addEventListener('click', () => {
  const a = $('cmp-a').value;
  $('cmp-a').value = $('cmp-b').value;
  $('cmp-b').value = a;
  runCompare();
});

// ---------------------------------------------------------------- one-text tools

let caseStyle = 'sentence';

function runSingle() {
  const text = $('src').value;
  const summary = $('out-summary');
  let result = '';
  if (tool === 'lines') {
    const r = cleanLines(text, {
      dedupe: $('ln-dedupe').checked,
      dedupeIgnoreCase: $('ln-nocase').checked,
      removeEmpty: $('ln-empty').checked,
      trim: $('ln-trim').checked,
      reverse: $('ln-reverse').checked,
      number: $('ln-number').checked,
      sort: $('ln-sort').value,
    });
    result = r.text;
    summary.textContent = text === '' ? '' : `${plural(r.after, 'line')} kept${r.removed ? `, ${r.removed.toLocaleString()} removed` : ''}.`;
  } else if (tool === 'case') {
    result = changeCase(text, caseStyle);
    summary.textContent = '';
  } else if (tool === 'replace') {
    const r = findReplace(text, $('rp-find').value, $('rp-with').value, {
      matchCase: $('rp-case').checked,
      wholeWord: $('rp-word').checked,
      regex: $('rp-regex').checked,
    });
    $('rp-find').classList.toggle('invalid', Boolean(r.error));
    if (r.error) {
      summary.textContent = `That pattern is not valid: ${r.error}`;
      result = text;
    } else {
      result = r.text;
      summary.textContent = $('rp-find').value === '' ? '' : r.count ? `${plural(r.count, 'match', 'matches')} replaced.` : 'No matches.';
    }
  } else if (tool === 'count') {
    const c = countText(text);
    $('ct-words').textContent = c.words.toLocaleString();
    $('ct-chars').textContent = c.characters.toLocaleString();
    $('ct-nospace').textContent = c.noSpaces.toLocaleString();
    $('ct-sentences').textContent = c.sentences.toLocaleString();
    $('ct-paragraphs').textContent = c.paragraphs.toLocaleString();
    $('ct-lines').textContent = c.lines.toLocaleString();
    $('ct-read').textContent = duration(c.readSeconds);
    $('ct-speak').textContent = duration(c.speakSeconds);
    const top = topWords(text, 8).filter((w) => w.count > 1);
    $('ct-top-wrap').hidden = top.length === 0;
    $('ct-top').replaceChildren(
      ...top.map((w) => {
        const li = document.createElement('li');
        li.className = 'chip';
        li.textContent = `${w.word} × ${w.count}`;
        return li;
      }),
    );
    return;
  }
  $('out').value = result;
  const empty = result === '';
  for (const id of ['out-copy', 'out-save', 'out-reuse']) $(id).disabled = empty;
}

const singleSoon = debounce(runSingle, 120);
for (const id of ['src', 'rp-find', 'rp-with']) $(id).addEventListener('input', singleSoon);
for (const id of ['ln-dedupe', 'ln-nocase', 'ln-empty', 'ln-trim', 'ln-reverse', 'ln-number', 'ln-sort', 'rp-case', 'rp-word', 'rp-regex']) {
  $(id).addEventListener('change', runSingle);
}

const styles = [...$('case-styles').querySelectorAll('button')];
function pickStyle(btn, focus = false) {
  caseStyle = btn.dataset.style;
  for (const b of styles) {
    b.setAttribute('aria-checked', String(b === btn));
    b.tabIndex = b === btn ? 0 : -1;
  }
  if (focus) btn.focus();
  runSingle();
}
pickStyle(styles[0]);
$('case-styles').addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest('button') : null;
  if (b) pickStyle(b);
});
$('case-styles').addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step) return;
  const i = styles.findIndex((b) => b.getAttribute('aria-checked') === 'true');
  pickStyle(styles[(i + step + styles.length) % styles.length], true);
  e.preventDefault();
});

// ---------------------------------------------------------------- result actions

$('out-copy').addEventListener('click', async () => {
  const text = $('out').value;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    $('out').select();
    document.execCommand('copy');
  }
  haptic();
  capsule.show('Copied', { tone: 'ok' });
});

$('out-save').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([$('out').value], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${tool === 'lines' ? 'clean-lines' : tool === 'case' ? 'changed-case' : 'replaced'}.txt`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  capsule.show(`Saved ${a.download}`, { tone: 'ok' });
});

$('out-reuse').addEventListener('click', () => {
  $('src').value = $('out').value;
  runSingle();
  $('src').focus();
});

// ---------------------------------------------------------------- start

// A link such as text-tools.html#count opens that tool.
function openFromHash() {
  const wanted = location.hash.slice(1);
  if (wanted === tool || (wanted !== 'compare' && !SINGLE.includes(wanted))) return false;
  document.getElementById(`tab-${wanted}`).click();
  return true;
}
if (!openFromHash()) showTool('compare');
addEventListener('hashchange', openFromHash);
