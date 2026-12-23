// hushpoint website: hero terminal, playground, rules, snippets and downloads.
// The playground imports the real hushpoint modules (copied to lib/src by `npm run site`),
// so what you see here is exactly what the command-line tool reports. Nothing leaves the page.

import { capsule, countUp, haptic, initFx, initSegmented, reducedMotion, viewTransition } from './fx.js';
import { initSuite } from './suite.js';
import { Editor, commentFor, highlightLine, secretEnd } from './editor.js';
import { ansiLines, esc, jsonToHtml } from './term.js';
import { checkSample, initSample, scanSamples } from './samples.js';
import { checkEnv } from './lib/src/check.js';
import { formatCheck, formatScan, palette } from './lib/src/format.js';
import { makeExample } from './lib/src/init.js';
import { parseEnv } from './lib/src/parse.js';
import { isSecretName, listRules } from './lib/src/rules.js';
import { scanText } from './lib/src/textscan.js';

initFx();

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const ansi = palette(true);
const MAX_BYTES = 1024 * 1024;

// Vibrate only right after a real tap (browsers refuse it otherwise and log an error).
const tick = (ms) => {
  if (navigator.userActivation?.isActive) haptic(ms);
};

const ICON = {
  error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>',
  warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M12 6v8M12 18.5v.5"/></svg>',
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
};

/* ==================================================================== copy helper */

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    capsule.show('Copied', { tone: 'ok', duration: 1500 });
    if (button) {
      button.classList.add('copied');
      setTimeout(() => button.classList.remove('copied'), 1600);
    }
    tick(8);
  } catch {
    capsule.show("Couldn't copy. Select the text and press Ctrl+C", { tone: 'warn' });
  }
}

document.addEventListener('click', (e) => {
  const btn = e.target instanceof Element ? e.target.closest('[data-copy]') : null;
  if (btn) copyText($(btn.dataset.copy).textContent, btn);
});

/* ==================================================================== downloads + install */

async function detectSystem() {
  const ua = navigator.userAgent;
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  let arch = '';
  try {
    arch = (await navigator.userAgentData?.getHighEntropyValues?.(['architecture']))?.architecture || '';
  } catch {
    /* not available */
  }
  if (/android|iphone|ipad/i.test(ua)) return [];
  if (/win/i.test(platform) || /windows/i.test(ua)) return ['windows-x64'];
  if (/mac/i.test(platform) || /mac os x/i.test(ua)) {
    if (arch === 'arm') return ['macos-arm64'];
    if (arch === 'x86') return ['macos-x64'];
    return ['macos-arm64', 'macos-x64'];
  }
  if (/linux/i.test(platform)) return [/arm|aarch64/i.test(platform + arch) ? 'linux-arm64' : 'linux-x64'];
  return [];
}

const INSTALL = {
  npx: { cmd: 'npx github:hanish-tolana/env-secret-scanner check', note: 'Needs Node.js 18 or newer. Nothing to install.' },
  npm: { cmd: 'npm install --global github:hanish-tolana/env-secret-scanner', note: 'Installs the hushpoint command for every project.' },
  binary: { cmd: '', note: 'A standalone program for your system. No Node.js needed.' },
};

(async () => {
  const systems = await detectSystem();
  for (const os of systems) {
    const card = $(`.dl[data-os="${os}"]`);
    card?.classList.add('rec');
    card?.querySelector('.dl-rec')?.removeAttribute('hidden');
  }
  const first = systems[0] && $(`.dl[data-os="${systems[0]}"]`);
  INSTALL.binary.cmd = first ? first.querySelector('.dl-file').textContent : 'Pick your system below';
  INSTALL.binary.href = first ? first.href : '#download';

  initSegmented($('.install-tabs'), (value) => {
    const item = INSTALL[value];
    $('#install-cmd').textContent = item.cmd;
    $('#install-note').textContent = item.note;
    const isBinary = value === 'binary';
    $('#install-download').hidden = !isBinary;
    $('#install-download').href = item.href || '#download';
    $('.install .copy-btn').hidden = isBinary;
  });
})();

/* ==================================================================== hero terminal */

function heroSteps() {
  const s = checkSample();
  const check = checkEnv({ envText: s.env, exampleText: s.example });
  const config = scanSamples()[0];
  const findings = scanText(config.text, { path: config.name });
  return [
    {
      cmd: 'hushpoint check',
      out: formatCheck(check, { envPath: '.env', examplePath: '.env.example', c: ansi }),
      badge: { tone: 'danger', text: `${plural(check.errors.length, 'error')} · exit 1` },
    },
    {
      cmd: 'hushpoint hook install',
      out:
        `${ansi.green('✔')} Installed pre-commit hook: .git/hooks/pre-commit\n` +
        ansi.gray('  Every commit now runs: "/usr/local/bin/hushpoint" scan --staged') + '\n',
      badge: { tone: 'ok', text: 'Hook installed' },
    },
    {
      cmd: 'git commit -m "Add payments"',
      out:
        formatScan({ findings, problems: [], skipped: [], filesScanned: 1 }, { c: ansi }) +
        ansi.gray('Commit blocked by hushpoint. To commit anyway (not recommended): git commit --no-verify') + '\n',
      badge: { tone: 'danger', text: 'Commit blocked' },
    },
  ];
}

const PROMPT = '<span class="t-path">~/shop</span> <span class="t-dollar">$</span> ';

function heroTerminal() {
  const term = $('#hero-term');
  const badge = $('#hero-badge');
  const steps = heroSteps();
  const setBadge = ({ tone, text }) => {
    badge.classList.remove('pop', 't-ok', 't-danger', 't-warn');
    badge.querySelector('.term-badge-text').textContent = text;
    void badge.offsetWidth;
    badge.classList.add('pop', `t-${tone}`);
  };
  const line = (html) => {
    const d = document.createElement('div');
    d.className = 't-line';
    d.innerHTML = html;
    term.append(d);
    return d;
  };

  if (reducedMotion()) {
    for (const step of steps) {
      line(`${PROMPT}<span class="t-cmd">${esc(step.cmd)}</span>`);
      term.insertAdjacentHTML('beforeend', ansiLines(step.out).join(''));
    }
    setBadge(steps[2].badge);
    term.scrollTop = term.scrollHeight;
    return;
  }

  let visible = true;
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(term);
  // A pausable wait: time only passes while the terminal is on screen and the tab is visible.
  const sleep = (ms) =>
    new Promise((resolve) => {
      let left = ms;
      let last = performance.now();
      const tick = (now) => {
        if (visible) left -= now - last;
        last = now;
        if (left <= 0) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  const toBottom = () => term.scrollTo({ top: term.scrollHeight });

  (async () => {
    for (;;) {
      term.replaceChildren();
      for (const step of steps) {
        const row = line(PROMPT);
        const cmd = document.createElement('span');
        cmd.className = 't-cmd';
        const caret = document.createElement('span');
        caret.className = 't-caret';
        row.append(cmd, caret);
        toBottom();
        await sleep(650);
        for (const ch of step.cmd) {
          cmd.textContent += ch;
          await sleep(32 + Math.random() * 46);
        }
        await sleep(420);
        caret.remove();
        for (const html of ansiLines(step.out)) {
          term.insertAdjacentHTML('beforeend', html);
          toBottom();
          await sleep(55);
        }
        setBadge(step.badge);
        await sleep(2700);
      }
      const idle = line(PROMPT);
      idle.insertAdjacentHTML('beforeend', '<span class="t-caret"></span>');
      toBottom();
      await sleep(3200);
    }
  })();
}

heroTerminal();

/* ==================================================================== playground */

const pg = $('#pg');
const state = {
  mode: 'check',
  view: 'list',
  strict: false,
  keep: true,
  files: scanSamples(),
  active: 0,
  tone: null,
  counts: {},
  seen: new Set(),
};

const HINTS = {
  check: 'Compare <code>.env</code> with <code>.env.example</code>.',
  scan: 'Find secrets in files, the way the pre-commit hook does.',
  init: 'Turn a <code>.env</code> into a <code>.env.example</code> without the secrets.',
};
const LIST_LABEL = { check: 'Issues', scan: 'Findings', init: 'Output' };

let pending = 0;
const schedule = () => {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(() => update());
};

const ed = {
  checkEnv: new Editor($('[data-editor="check-env"]'), { onInput: schedule, placeholder: 'PORT=3000\nAPI_KEY=…' }),
  checkExample: new Editor($('[data-editor="check-example"]'), { onInput: schedule, placeholder: '# required\nAPI_KEY=' }),
  scan: new Editor($('[data-editor="scan"]'), {
    onInput: () => {
      state.files[state.active].text = ed.scan.value;
      schedule();
    },
    onRename: (name) => {
      state.files[state.active].name = name;
      schedule();
    },
    onRemove: () => removeFile(state.active),
    placeholder: 'Paste any file: code, config, scripts…',
  }),
  initEnv: new Editor($('[data-editor="init-env"]'), { onInput: schedule, placeholder: 'Paste your .env here' }),
  initOut: new Editor($('[data-editor="init-out"]')),
};
const editorForFile = (file) => (file === '.env.example' ? ed.checkExample : ed.checkEnv);

// Dropping a file onto an editor loads it (it is read here, in the page, and never uploaded).
for (const [key, editor] of Object.entries(ed)) {
  editor.root.addEventListener('editor-file', async (e) => {
    const file = e.detail;
    if (file.size > MAX_BYTES) return capsule.show(`${file.name} is larger than 1 MB`, { tone: 'warn' });
    const text = await file.text();
    if (text.includes('\0')) return capsule.show(`${file.name} looks like a binary file`, { tone: 'warn' });
    editor.value = text;
    if (key === 'scan') {
      state.files[state.active] = { name: file.name, text };
      editor.setName(file.name);
    }
    update();
    capsule.show(`Loaded ${file.name}`, { tone: 'ok' });
  });
}

function loadSamples() {
  const c = checkSample();
  ed.checkEnv.value = c.env;
  ed.checkExample.value = c.example;
  ed.initEnv.value = initSample();
  state.files = scanSamples();
  selectFile(0, false);
}

/* ---- scan files (tabs) */

function renderTabs(perFile = new Map()) {
  const box = $('#scan-files');
  const tabs = state.files.map((f, i) => {
    const count = perFile.get(i)?.length ?? 0;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'file-tab';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(i === state.active));
    b.innerHTML = `<span>${esc(f.name || 'untitled')}</span>${count ? `<span class="file-count" aria-label="${plural(count, 'finding')}">${count}</span>` : ''}`;
    b.addEventListener('click', () => selectFile(i));
    return b;
  });
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'file-tab file-add';
  add.setAttribute('aria-label', 'Add a file');
  add.textContent = '+';
  add.addEventListener('click', addFile);
  box.replaceChildren(...tabs, add);
}

function selectFile(i, run = true) {
  state.active = Math.max(0, Math.min(i, state.files.length - 1));
  const f = state.files[state.active];
  ed.scan.setName(f.name);
  ed.scan.value = f.text;
  ed.scan.root.querySelector('.code-remove').hidden = state.files.length < 2;
  if (run) update();
}

function addFile() {
  let n = 1;
  while (state.files.some((f) => f.name === `notes-${n}.txt`)) n++;
  state.files.push({ name: `notes-${n}.txt`, text: '' });
  selectFile(state.files.length - 1);
  ed.scan.ta.focus();
}

function removeFile(i) {
  if (state.files.length < 2) return;
  const removed = state.files.splice(i, 1)[0];
  selectFile(Math.min(i, state.files.length - 1));
  capsule.show(`Removed ${removed.name || 'the file'}`, {
    tone: 'info',
    action: {
      label: 'Undo',
      onClick: () => {
        state.files.splice(i, 0, removed);
        selectFile(i);
      },
    },
  });
}

/* ---- fixes: one click, with Undo */

function snapshot() {
  return {
    env: ed.checkEnv.value,
    example: ed.checkExample.value,
    files: state.files.map((f) => ({ ...f })),
    active: state.active,
  };
}

function restore(s) {
  ed.checkEnv.value = s.env;
  ed.checkExample.value = s.example;
  state.files = s.files;
  selectFile(s.active, false);
  update();
}

function applyFix(fix) {
  const before = snapshot();
  state.undo = before;
  tick(10);
  fix.run();
  update();
  if (state.tone !== 'ok') capsule.show(fix.done, { tone: 'ok', action: { label: 'Undo', onClick: () => restore(before) } });
}

const lines = (text) => text.split('\n');
function appendLine(editor, line) {
  const text = editor.value;
  editor.value = text + (text === '' || text.endsWith('\n') ? '' : '\n') + line + '\n';
}
function replaceLine(editor, n, replacement) {
  const all = lines(editor.value);
  if (replacement === null) all.splice(n - 1, 1);
  else all[n - 1] = replacement;
  editor.value = all.join('\n');
}
function randomSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function checkFixes(issue) {
  const { code, key, line, file } = issue;
  if (code === 'missing-key') {
    return [{ label: 'Add to .env', done: `Added ${key} to .env`, run: () => appendLine(ed.checkEnv, `${key}=`) }];
  }
  if (code === 'undocumented-key') {
    return [{ label: 'Document it', done: `Added ${key} to .env.example`, run: () => appendLine(ed.checkExample, `${key}=`) }];
  }
  if (code === 'empty-required' && isSecretName(key)) {
    return [{ label: 'Generate', done: `Filled ${key} with a random value`, run: () => replaceLine(ed.checkEnv, line, `${key}=${randomSecret()}`) }];
  }
  if (code === 'duplicate-key') {
    const editor = editorForFile(file);
    return [{
      label: 'Keep last',
      done: `Removed the extra ${key}`,
      run: () => {
        const entries = parseEnv(editor.value).entries.filter((e) => e.key === key);
        for (const e of entries.slice(0, -1).reverse()) {
          const all = lines(editor.value);
          all.splice(e.line - 1, e.endLine - e.line + 1);
          editor.value = all.join('\n');
        }
      },
    }];
  }
  if (code === 'secret-in-example') {
    return [{
      label: 'Use placeholder',
      done: 'Removed the secret from .env.example',
      run: () => {
        const text = lines(ed.checkExample.value)[line - 1] ?? '';
        const m = /^(\s*(?:export\s+)?[^\s=#]+\s*=)/.exec(text);
        replaceLine(ed.checkExample, line, m ? m[1] : null);
      },
    }];
  }
  return [];
}

function scanFixes(f) {
  const file = state.files[f.fileIndex];
  const edit = (change) => () => {
    const all = lines(file.text);
    all[f.line - 1] = change(all[f.line - 1]);
    file.text = all.join('\n');
    // Show the file that changed.
    if (state.active === f.fileIndex) ed.scan.value = file.text;
    else selectFile(f.fileIndex, false);
  };
  return [
    {
      label: 'Redact',
      done: `Removed the secret from ${file.name}:${f.line}`,
      run: edit((l) => l.slice(0, f.column - 1) + '********' + l.slice(secretEnd(l, f.column - 1))),
    },
    {
      label: 'Allow',
      done: `Marked ${file.name}:${f.line} as allowed`,
      run: edit((l) => `${l}  ${commentFor(file.name)} hushpoint:allow`),
    },
  ];
}

/* ---- running hushpoint */

function runCheck() {
  const envText = ed.checkEnv.value;
  const exampleText = ed.checkExample.value;
  const r = checkEnv({ envText, exampleText });
  const failed = r.errors.length > 0 || (state.strict && r.warnings.length > 0);
  const issues = [...r.errors, ...r.warnings];
  const empty = !envText.trim() && !exampleText.trim();

  // Line marks in both editors.
  const marks = { '.env': new Map(), '.env.example': new Map() };
  for (const i of issues) {
    if (!i.line) continue;
    const m = marks[i.file];
    if (m && m.get(i.line) !== 'err') m.set(i.line, i.level === 'error' ? 'err' : 'warn');
  }
  ed.checkEnv.setMarks(marks['.env']);
  ed.checkExample.setMarks(marks['.env.example']);

  return {
    empty,
    failed,
    tone: empty ? 'idle' : r.errors.length ? 'danger' : r.warnings.length ? 'warn' : 'ok',
    counts: { errors: r.errors.length, warnings: r.warnings.length },
    okText: `<code>.env</code> matches <code>.env.example</code>`,
    okSub: plural(r.keys, 'key') + ' checked',
    cmd: `$ hushpoint check${state.strict ? ' --strict' : ''}`,
    items: issues.map((i) => ({
      id: `${i.code}|${i.file}|${i.key ?? ''}|${i.message}`,
      level: i.level,
      msg: esc(i.message),
      meta: `${i.line ? `${i.file}:${i.line}` : i.file} · ${i.code}`,
      jump: () => jumpCheck(i),
      fixes: checkFixes(i),
    })),
    term: formatCheck(r, { envPath: '.env', examplePath: '.env.example', c: ansi }),
    json: { command: 'check', ok: !failed, env: '.env', example: '.env.example', ...r },
  };
}

function jumpCheck(i) {
  if (i.line) return editorForFile(i.file).focusLine(i.line);
  if (i.code === 'missing-key') {
    const entry = parseEnv(ed.checkExample.value).entries.find((e) => e.key === i.key);
    if (entry) ed.checkExample.focusLine(entry.line);
  }
}

function runScan() {
  const perFile = new Map();
  const all = [];
  state.files.forEach((f, i) => {
    const found = scanText(f.text, { path: f.name || 'untitled' }).map((x) => ({ ...x, fileIndex: i }));
    perFile.set(i, found);
    all.push(...found);
  });
  // Same order as the command-line tool: by path, then line, then column.
  all.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column);
  const active = state.files[state.active];
  const mine = perFile.get(state.active) || [];
  const textLines = lines(active.text);
  ed.scan.setMarks(
    new Map(mine.map((f) => [f.line, 'err'])),
    mine.map((f) => ({ line: f.line, start: f.column - 1, end: secretEnd(textLines[f.line - 1] || '', f.column - 1) })),
  );
  renderTabs(perFile);

  const files = new Set(all.map((f) => f.path)).size;
  const result = { findings: all.map(({ fileIndex, ...f }) => f), problems: [], skipped: [], filesScanned: state.files.length };
  const anyText = state.files.some((f) => f.text.trim());
  return {
    empty: !anyText,
    failed: all.length > 0,
    tone: !anyText ? 'idle' : all.length ? 'danger' : 'ok',
    counts: { secrets: all.length, files },
    okText: 'No secrets found',
    okSub: `${plural(state.files.length, 'file')} scanned`,
    cmd: `$ hushpoint scan ${state.files.map((f) => f.name || 'untitled').join(' ')}`,
    items: all.map((f) => ({
      id: `${f.fileIndex}|${f.line}|${f.column}|${f.rule}`,
      level: 'error',
      msg: `${esc(f.description)} <span class="issue-preview">${esc(f.preview)}</span>`,
      meta: `${f.path}:${f.line}:${f.column} · ${f.rule}`,
      jump: () => {
        if (state.active !== f.fileIndex) selectFile(f.fileIndex);
        ed.scan.focusLine(f.line);
      },
      fixes: scanFixes(f),
    })),
    term: formatScan(result, { c: ansi }),
    json: { command: 'scan', ok: all.length === 0, staged: false, filesScanned: result.filesScanned, findings: result.findings, problems: [], skipped: [] },
  };
}

function runInit() {
  const source = ed.initEnv.value;
  const r = makeExample(source, { keepDefaults: state.keep });
  ed.initOut.value = r.text;
  // Mark which values were removed and which were kept.
  const input = new Map();
  for (const e of parseEnv(source).entries) if (!input.has(e.key)) input.set(e.key, e);
  const marks = new Map();
  for (const e of parseEnv(r.text).entries) {
    if (e.value !== '') marks.set(e.line, 'kept');
    else if (input.get(e.key)?.value) marks.set(e.line, 'removed');
  }
  ed.initOut.setMarks(marks);
  const kept = r.kept.length ? `, kept ${r.kept.length} default${r.kept.length === 1 ? '' : 's'}` : '';
  return {
    empty: !source.trim(),
    failed: false,
    tone: source.trim() ? 'ok' : 'idle',
    counts: { keys: r.keys, kept: r.kept.length },
    cmd: `$ hushpoint init${state.keep ? ' --keep-defaults' : ''}`,
    items: [],
    term:
      `${ansi.green('✔')} Wrote .env.example` + ansi.gray(` (${r.keys} keys${kept})`) + '\n' +
      ansi.gray('Tip: put "# required" above keys that must have a value; hushpoint check will enforce it.') + '\n',
    json: { command: 'init', ok: true, from: '.env', out: '.env.example', keys: r.keys, keptDefaults: r.kept },
  };
}

/* ---- drawing the results */

function titleHtml(res) {
  if (res.empty) {
    return state.mode === 'scan' ? 'Paste a file to scan it' : state.mode === 'init' ? 'Paste a .env to begin' : 'Paste your two files to begin';
  }
  const n = (key, cls = '') => `<b class="num ${cls}" data-k="${key}">${res.counts[key]}</b>`;
  if (state.mode === 'check') {
    const { errors, warnings } = res.counts;
    if (!errors && !warnings) return 'All good';
    const parts = [];
    if (errors) parts.push(`${n('errors', 'n-err')} error${errors === 1 ? '' : 's'}`);
    if (warnings) parts.push(`${n('warnings', 'n-warn')} warning${warnings === 1 ? '' : 's'}`);
    return parts.join(' · ');
  }
  if (state.mode === 'scan') {
    const { secrets, files } = res.counts;
    if (!secrets) return 'No secrets found';
    return `${n('secrets', 'n-err')} possible secret${secrets === 1 ? '' : 's'} in ${n('files')} file${files === 1 ? '' : 's'}`;
  }
  const { kept } = res.counts;
  return `${n('keys')} keys${kept ? ` · ${n('kept')} kept` : ''}`;
}

function renderList(res) {
  const list = $('#issues');
  if (!res.items.length) {
    const idle = res.empty;
    list.innerHTML = `<li class="issues-empty${idle ? ' idle' : ''}">
        <span class="empty-icon">${idle ? ICON.file : ICON.ok}</span>
        <strong>${idle ? 'Nothing to check yet' : res.okText}</strong>
        <span class="small">${idle ? 'Paste text, drop a file, or press Sample.' : res.okSub}</span>
      </li>`;
    state.seen = new Set();
    return;
  }
  const seen = new Set();
  let fresh = 0;
  const items = res.items.map((item) => {
    seen.add(item.id);
    const li = document.createElement('li');
    li.className = `issue lv-${item.level}`;
    if (!state.seen.has(item.id)) {
      li.classList.add('enter');
      li.style.setProperty('--i', String(fresh++));
    }
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'issue-jump';
    jump.title = 'Show this line';
    jump.innerHTML = `<span class="issue-icon">${ICON[item.level]}</span><span class="issue-text"><span class="issue-msg">${item.msg}</span><span class="issue-meta">${esc(item.meta)}</span></span>`;
    jump.addEventListener('click', item.jump);
    li.append(jump);
    if (item.fixes.length) {
      const fixes = document.createElement('span');
      fixes.className = 'issue-fixes';
      for (const fix of item.fixes) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn sm';
        b.textContent = fix.label;
        b.addEventListener('click', () => {
          b.disabled = true;
          applyFix(fix);
        });
        fixes.append(b);
      }
      li.append(fixes);
    }
    return li;
  });
  list.replaceChildren(...items);
  state.seen = seen;
}

function update(animateCounts = true) {
  cancelAnimationFrame(pending);
  const res = state.mode === 'check' ? runCheck() : state.mode === 'scan' ? runScan() : runInit();

  // Status ring, title and exit code.
  const ring = $('.ring');
  ring.setAttribute('class', `ring t-${res.tone}`);
  const title = $('#result-title');
  title.innerHTML = titleHtml(res);
  for (const el of $$('.num', title)) {
    const k = el.dataset.k;
    const to = res.counts[k];
    const from = state.counts[`${state.mode}:${k}`];
    if (animateCounts && from !== undefined && from !== to) countUp(el, to, { from, duration: 500 });
    state.counts[`${state.mode}:${k}`] = to;
  }
  $('#result-cmd').textContent = res.cmd;
  const exit = $('#exit-chip');
  exit.textContent = `exit ${res.failed ? 1 : 0}`;
  exit.className = `chip exit-chip mono ${res.empty ? '' : res.failed ? 'danger' : 'ok'}`;

  // Celebrate the moment everything turns green.
  const prev = state.tone;
  state.tone = res.tone;
  if (animateCounts && res.tone === 'ok' && (prev === 'danger' || prev === 'warn') && state.mode !== 'init') {
    ring.style.setProperty('--off', '100');
    void ring.getBoundingClientRect();
    ring.style.removeProperty('--off');
    ring.classList.add('celebrate');
    tick(14);
    const action = state.undo ? { label: 'Undo', onClick: () => restore(state.undo) } : null;
    capsule.show(state.mode === 'check' ? 'All good · exit 0' : 'No secrets left · exit 0', { tone: 'ok', action });
  }

  // Views.
  const listView = state.mode !== 'init';
  $('#issues').hidden = !listView;
  $('#init-out').hidden = listView;
  if (listView) renderList(res);
  $('#term-out').innerHTML = `<div class="t-line">${PROMPT}<span class="t-cmd">${esc(res.cmd.slice(2))}</span></div>${ansiLines(res.term).join('')}`;
  $('#json-out').innerHTML = jsonToHtml(res.json);
}

/* ---- controls */

const views = initSegmented($('.result-views'), (value) => {
  state.view = value;
  for (const v of $$('.result-view')) v.hidden = v.dataset.view !== value;
});

initSegmented($('.pg-modes'), (mode) => {
  const t = viewTransition(() => {
    state.mode = mode;
    state.tone = null;
    state.undo = null;
    pg.dataset.mode = mode;
    for (const pane of $$('.pg-pane')) pane.hidden = pane.dataset.pane !== mode;
    $('[data-opt="strict"]').hidden = mode !== 'check';
    $('[data-opt="keep"]').hidden = mode !== 'init';
    $('#pg-hint').innerHTML = HINTS[mode];
    $('#view-list').textContent = LIST_LABEL[mode];
    update(false);
    views.place(false);
  });
  // Switching again before the cross-fade ends skips it; that is fine.
  for (const p of [t?.ready, t?.finished, t?.updateCallbackDone]) p?.catch(() => {});
});

$('#opt-strict').addEventListener('change', (e) => {
  state.strict = e.target.checked;
  update();
});
$('#opt-keep').addEventListener('change', (e) => {
  state.keep = e.target.checked;
  update();
});

$('#pg-sample').addEventListener('click', () => {
  state.tone = null;
  state.undo = null;
  loadSamples();
  update(false);
  capsule.show('Samples loaded. The secrets in them are fake', { tone: 'info' });
});

$('#pg-clear').addEventListener('click', () => {
  const before = { ...snapshot(), init: ed.initEnv.value };
  if (state.mode === 'check') {
    ed.checkEnv.value = '';
    ed.checkExample.value = '';
  } else if (state.mode === 'scan') {
    state.files = [{ name: 'notes.txt', text: '' }];
    selectFile(0, false);
  } else {
    ed.initEnv.value = '';
  }
  state.tone = null;
  update(false);
  capsule.show('Cleared', {
    tone: 'info',
    action: {
      label: 'Undo',
      onClick: () => {
        ed.initEnv.value = before.init;
        restore(before);
      },
    },
  });
});

$('#init-copy').addEventListener('click', (e) => copyText(ed.initOut.value, e.currentTarget));
$('#init-download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([ed.initOut.value], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = '.env.example';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  capsule.show('Saved .env.example', { tone: 'ok' });
});

loadSamples();
update(false);

/* ==================================================================== rules */

(() => {
  const rules = listRules();
  for (const el of $$('[data-rule-count]')) el.textContent = String(rules.length);
  const list = $('#rules-list');
  list.replaceChildren(
    ...rules.map((r) => {
      const li = document.createElement('li');
      li.className = 'rule';
      li.dataset.search = `${r.name} ${r.id}`.toLowerCase();
      li.innerHTML = `<span class="rule-name">${esc(r.name)}</span><code class="rule-id">${esc(r.id)}</code>`;
      return li;
    }),
  );
  $('#rules-filter').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    let shown = 0;
    for (const li of list.children) {
      const hit = !q || li.dataset.search.includes(q);
      li.hidden = !hit;
      if (hit) shown++;
    }
    $('#rules-empty').hidden = shown > 0;
  });
})();

/* ==================================================================== CI and hook snippets */

const SNIPPETS = {
  actions: {
    file: '.github/workflows/hushpoint.yml',
    code: `name: hushpoint
on: [push, pull_request]
jobs:
  hushpoint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: lts/*
      - name: Look for secrets
        run: npx --yes github:hanish-tolana/env-secret-scanner scan
      - name: Example file is valid and has no secrets
        run: npx --yes github:hanish-tolana/env-secret-scanner check --env .env.example --example .env.example
`,
  },
  hook: {
    file: 'Terminal, in your repository',
    code: `# Every commit is scanned from now on
npx --yes github:hanish-tolana/env-secret-scanner hook install

# Or with the standalone program
hushpoint hook install

# To remove it again
hushpoint hook uninstall
`,
  },
  husky: {
    file: '.husky/pre-commit',
    code: `npx --yes github:hanish-tolana/env-secret-scanner scan --staged
`,
  },
  lefthook: {
    file: 'lefthook.yml',
    code: `pre-commit:
  commands:
    hushpoint:
      run: npx --yes github:hanish-tolana/env-secret-scanner scan --staged
`,
  },
};

{
  const show = (key) => {
    const s = SNIPPETS[key];
    $('#snippet-file').textContent = s.file;
    $('#snippet-code').innerHTML = s.code
      .replace(/\n$/, '')
      .split('\n')
      .map((l) => highlightLine(l, { syntax: 'code', name: s.file }))
      .join('\n');
    // The copy button reads textContent, which is the plain snippet.
  };
  initSegmented($('#snippet-tabs'), show);
  show('actions');
}

/* ==================================================================== quick actions */

const jump = (id) => () => {
  location.hash = '';
  location.hash = id;
};
initSuite({
  id: 'hushpoint',
  commands: [
    { label: 'Copy the install command', hint: 'Runs with npx, nothing to install', words: 'npm cli terminal', run: () => copyText($('#install-cmd').textContent) },
    { label: 'Try it on my own files', hint: 'The playground, in your browser', words: 'check scan env demo', run: jump('playground') },
    ...[['compare', 'Compare two texts', 'diff checker'], ['lines', 'Remove duplicate lines', 'sort clean list'], ['case', 'Change case', 'upper lower title'], ['count', 'Count words and characters', 'length reading time'], ['replace', 'Find and replace', 'regex'], ['convert', 'Format JSON, Base64 or URL', 'encode decode beautify minify'], ['make', 'Make a password or UUID', 'random generator secret key']].map(([id, label, words]) => ({ group: 'Text tools', label, words, run: () => location.assign(`text-tools.html#${id}`) })),
    { group: 'On this page', label: 'What it looks for', hint: 'All detection rules', words: 'secrets keys tokens', run: jump('rules') },
    { group: 'On this page', label: 'Use it in CI', hint: 'GitHub Actions and pre-commit', words: 'hook pipeline', run: jump('ci') },
    { group: 'On this page', label: 'Download a standalone program', hint: 'Windows, Mac, Linux', words: 'binary exe', run: jump('download') },
  ],
});

// Offline support: the pages open without internet after the first visit.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
