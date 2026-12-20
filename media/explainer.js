/* envkeeper explainer scene: 36 s, 1920x1080, captions only (no voice).
   render(t) sets every element for time t, so the same t always gives the same frame.
   Every envkeeper output shown is real: media/build-data.mjs runs the real modules on the
   website's sample files and writes explainer-data.js (window.EK).
   A classic script on purpose: the renderer opens this page from disk, where module imports are refused. */
(function () {
  'use strict';

  window.SCENE = { width: 1920, height: 1080, duration: 36, fps: 30 };
  const OWNER = new URLSearchParams(location.search).get('owner') || 'hanish-tolana';
  const EK = window.EK;
  const $ = (id) => document.getElementById(id);

  // ---------------------------------------------------------------- helpers
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const prog = (t, a, b) => clamp((t - a) / (b - a));
  const easeOut = (p) => 1 - Math.pow(1 - p, 3);
  const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const pop = (p) => (p <= 0 ? 0 : p >= 1 ? 1 : 1 - Math.exp(-6 * p) * Math.cos(11 * p)); // lively overshoot
  const glide = (p) => (p <= 0 ? 0 : p >= 1 ? 1 : 1 - Math.exp(-7 * p) * Math.cos(7 * p)); // gentle settle
  const fade = (t, a, b, c, d) => Math.min(prog(t, a, b), 1 - prog(t, c, d));
  const lerp = (a, b, p) => a + (b - a) * p;
  const typed = (s, t, start, cps) => s.slice(0, clamp(Math.floor((t - start) * cps), 0, s.length));
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const f1 = (n) => n.toFixed(1);

  function show(el, o) {
    o = clamp(o);
    // Exactly 1 when fully shown: a lower opacity would cut liquid glass inside off from the page behind.
    el.style.opacity = o >= 1 ? '1' : o.toFixed(3);
    el.style.visibility = o > 0.001 ? 'visible' : 'hidden';
  }
  function place(el, x, y, s = 1) {
    el.style.transform = `translate(${f1(x)}px, ${f1(y)}px)${s !== 1 ? ` scale(${s.toFixed(4)})` : ''}`;
  }
  function rise(el, p, dy = 40, s0 = 1) {
    show(el, p);
    el.style.transform = `translateY(${f1((1 - p) * dy)}px)${s0 !== 1 ? ` scale(${lerp(s0, 1, p).toFixed(4)})` : ''}`;
  }
  function vis(el, on) {
    el.style.visibility = on ? 'visible' : 'hidden';
  }

  // ---------------------------------------------------------------- Liquid Glass lens (same maths as site/fx.js)
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let defs = null;
  let lensN = 0;

  function lensMap(w, h, radius, bezel) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    const data = img.data;
    const hw = w / 2;
    const hh = h / 2;
    const r = Math.max(0, radius);
    for (let y = 0; y < h; y++) {
      const py = y + 0.5 - hh;
      const qy = Math.abs(py) - (hh - r);
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - hw;
        const qx = Math.abs(px) - (hw - r);
        const ox = Math.max(qx, 0);
        const oy = Math.max(qy, 0);
        const dist = -(Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r);
        let dx = 0;
        let dy = 0;
        if (dist >= 0 && dist < bezel) {
          let nx;
          let ny;
          if (ox > 0 || oy > 0) {
            nx = ox * Math.sign(px);
            ny = oy * Math.sign(py);
          } else if (qx > qy) {
            nx = Math.sign(px);
            ny = 0;
          } else {
            nx = 0;
            ny = Math.sign(py);
          }
          const len = Math.hypot(nx, ny) || 1;
          const k0 = 1 - dist / bezel;
          const k = 1 - Math.sqrt(1 - k0 * k0);
          dx = (-nx / len) * k;
          dy = (-ny / len) * k;
        }
        const i = (y * w + x) * 4;
        data[i] = 128 + dx * 127;
        data[i + 1] = 128 + dy * 127;
        data[i + 2] = 128;
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function attrs(el, a) {
    for (const k in a) el.setAttribute(k, String(a[k]));
    return el;
  }

  function lens(el, opt = {}) {
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    if (w < 8 || h < 8) return;
    const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, h / 2, w / 2);
    const bezel = opt.bezel || Math.max(6, Math.min(Math.min(h, w) * 0.32, 40));
    const strength = opt.strength || Math.min(26, bezel * 0.9);
    if (!defs) {
      const svg = attrs(document.createElementNS(SVG_NS, 'svg'), { width: 0, height: 0, 'aria-hidden': 'true' });
      svg.style.position = 'absolute';
      defs = document.createElementNS(SVG_NS, 'defs');
      svg.append(defs);
      document.body.append(svg);
    }
    const id = `lens-${++lensN}`;
    const f = attrs(document.createElementNS(SVG_NS, 'filter'), { id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
    f.append(attrs(document.createElementNS(SVG_NS, 'feImage'), { href: lensMap(w, h, radius, bezel), x: 0, y: 0, width: w, height: h, result: 'map', preserveAspectRatio: 'none' }));
    const channels = [
      ['R', strength, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['G', strength * 0.93, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'],
      ['B', strength * 0.86, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0'],
    ];
    for (const [c, scale, matrix] of channels) {
      f.append(
        attrs(document.createElementNS(SVG_NS, 'feDisplacementMap'), { in: 'SourceGraphic', in2: 'map', scale: (scale * 2).toFixed(1), xChannelSelector: 'R', yChannelSelector: 'G', result: `d${c}` }),
        attrs(document.createElementNS(SVG_NS, 'feColorMatrix'), { in: `d${c}`, type: 'matrix', values: matrix, result: `c${c}` }),
      );
    }
    f.append(
      attrs(document.createElementNS(SVG_NS, 'feBlend'), { in: 'cR', in2: 'cG', mode: 'screen', result: 'rg' }),
      attrs(document.createElementNS(SVG_NS, 'feBlend'), { in: 'rg', in2: 'cB', mode: 'screen' }),
    );
    defs.append(f);
    el.style.setProperty('--lens', `url(#${id})`);
    el.classList.add('lensing');
  }

  let lensesBuilt = false;
  function buildLenses() {
    if (lensesBuilt) return;
    lensesBuilt = true;
    const strong = { bezel: 26, strength: 30 };
    lens($('s1-flag'), strong);
    lens($('s3-ok'), strong);
    lens($('s3-badge'), strong);
    lens($('modes'));
    lens($('s4-arrow'), { bezel: 30, strength: 26 });
    lens($('end-url'), { bezel: 28, strength: 26 });
    document.querySelectorAll('.fact').forEach((el) => lens(el, { bezel: 24, strength: 24 }));
  }

  // ---------------------------------------------------------------- code views
  function codeView(root, lines) {
    const gutter = document.createElement('div');
    gutter.className = 'cv-gutter';
    gutter.innerHTML = lines.map((_, i) => `<span>${i + 1}</span>`).join('');
    const pre = document.createElement('pre');
    pre.className = 'cv-code';
    // Line marks are switched on by render(t), at the moment the finding that explains them appears.
    pre.innerHTML = lines.map((l) => l.html.replace(/^<span class="ln[^"]*">/, '<span class="ln">')).join('');
    root.append(gutter, pre);
    return { rows: Array.from(pre.children), nums: Array.from(gutter.children), marks: lines.map((l) => l.mark) };
  }

  // ---------------------------------------------------------------- 1. hook: a pasted key, pushed
  $('s1-name').textContent = EK.config.name;
  const s1 = codeView($('s1-code'), EK.config.lines);
  const PASTED = EK.config.lines.findIndex((l) => l.mark === 'err'); // the first secret: the key that gets pasted

  function scene1(t) {
    const o = fade(t, -1, 0, 5.0, 5.4);
    show($('s1'), o);
    if (o <= 0) return;
    const ip = easeOut(prog(t, 0, 0.7));
    $('s1-win').style.transform = `translateY(${f1((1 - ip) * 24)}px) scale(${lerp(0.97, 1, ip).toFixed(4)})`;

    // The key is pasted in: the line appears and the lines below make room for it.
    const room = glide(prog(t, 0.55, 1.15));
    const lh = s1.rows[0].offsetHeight || 40;
    s1.rows.forEach((row, i) => {
      if (i === PASTED) row.style.opacity = prog(t, 0.7, 0.95).toFixed(3);
      else if (i > PASTED) row.style.transform = `translateY(${f1((room - 1) * lh)}px)`;
    });
    s1.nums[s1.nums.length - 1].style.opacity = room.toFixed(3);
    const marked = t >= 1.35;
    $('s1-code').classList.toggle('unmarked', !marked);
    s1.rows[PASTED].classList.toggle('m-err', marked);

    rise($('s1-term'), easeOut(prog(t, 2.1, 2.6)), 30);
    $('s1-cmd').textContent = typed('git push', t, 2.7, 15);
    vis($('s1-caret'), t < 3.4);
    vis($('s1-out'), t >= 3.4);

    const flag = $('s1-flag');
    show(flag, prog(t, 3.5, 3.75));
    place(flag, lerp(1640, 560, glide(prog(t, 3.5, 4.75))) - Math.max(0, t - 4.75) * 24, 262);
  }

  // ---------------------------------------------------------------- 1b. brand
  function scene1b(t) {
    const o = fade(t, 5.25, 5.6, 7.35, 7.7);
    show($('s1b'), o);
    if (o <= 0) return;
    const lp = pop(prog(t, 5.3, 6.3));
    $('logo').style.transform = `scale(${lerp(0.55, 1, lp).toFixed(4)}) rotate(${((1 - lp) * -8).toFixed(2)}deg)`;
    const wp = easeOut(prog(t, 5.5, 6.2));
    const wm = $('wordmark');
    wm.style.opacity = wp.toFixed(3);
    wm.style.transform = `translateX(${f1((1 - wp) * 50)}px)`;
  }

  // ---------------------------------------------------------------- the Check / Scan / Init switch
  const segButtons = Array.from($('modes').querySelectorAll('button'));
  function modes(t) {
    const o = fade(t, 7.5, 7.9, 29.3, 29.7);
    show($('modes-layer'), o);
    if (o <= 0) return;
    $('modes').style.transform = `translateY(${f1((1 - easeOut(prog(t, 7.5, 8.0))) * -24)}px)`;
    const idx = glide(prog(t, 15.35, 16.25)) + glide(prog(t, 23.55, 24.45));
    $('modes-thumb').style.transform = `translateX(${f1(idx * segButtons[0].offsetWidth)}px)`;
    segButtons.forEach((b, i) => b.setAttribute('aria-selected', String(Math.round(idx) === i)));
  }

  // ---------------------------------------------------------------- 2. check
  const ckEnv = codeView($('s2-env-code'), EK.check.env);
  const ckExample = codeView($('s2-example-code'), EK.check.example);
  const ring = $('s2-ring');
  const ringBar = ring.querySelector('.ring-bar');
  const ringIcon = ring.querySelector('.ring-bad');
  const counts = /(\d+) (errors?)(?: · (\d+) (warnings?))?/.exec(EK.check.title);
  $('s2-cmd').textContent = '$ envkeeper check';

  const issues = EK.check.issues.map((it, n) => {
    const li = document.createElement('li');
    li.className = `iss lv-${it.level}`;
    li.innerHTML = `<span class="iss-icon">${it.level === 'error' ? '×' : '!'}</span><div><p class="iss-msg">${it.msg}</p><p class="iss-meta">${it.meta}</p></div>`;
    $('s2-issues').append(li);
    const m = /^(\.env(?:\.example)?)(?::(\d+))?/.exec(it.meta);
    return { li, at: 9.9 + n * 0.32, view: m && m[2] ? (m[1] === '.env' ? ckEnv : ckExample) : null, row: m && m[2] ? Number(m[2]) - 1 : -1 };
  });

  let titleShown = '';
  function scene2(t) {
    const o = fade(t, 7.6, 7.95, 15.1, 15.45);
    show($('s2'), o);
    if (o <= 0) return;
    rise($('s2-env'), easeOut(prog(t, 7.75, 8.35)), 50);
    rise($('s2-example'), easeOut(prog(t, 7.9, 8.5)), 50);
    rise($('s2-panel'), easeOut(prog(t, 8.5, 9.1)), 50, 0.97);

    ringBar.style.strokeDashoffset = (100 * (1 - easeInOut(prog(t, 9.1, 9.9)))).toFixed(2);
    const ip = pop(prog(t, 9.7, 10.4));
    ringIcon.style.opacity = clamp(ip * 1.6).toFixed(3);
    ringIcon.style.transform = `scale(${lerp(0.4, 1, ip).toFixed(4)})`;

    const cp = easeOut(prog(t, 9.3, 10.0));
    let title = `<span class="n-err">${Math.round(Number(counts[1]) * cp)}</span> ${counts[2]}`;
    if (counts[3]) title += ` · <span class="n-warn">${Math.round(Number(counts[3]) * cp)}</span> ${counts[4]}`;
    if (title !== titleShown) $('s2-title').innerHTML = titleShown = title;
    $('s2-title').style.opacity = prog(t, 9.3, 9.6).toFixed(3);

    const exit = $('s2-exit');
    const ep = pop(prog(t, 10.0, 10.6));
    exit.style.opacity = clamp(ep * 2).toFixed(3);
    exit.style.transform = `scale(${lerp(0.6, 1, ep).toFixed(4)})`;
    // "exit 1" pulses while the caption explains that it fails CI.
    const q = Math.max(prog(t, 11.7, 12.7), prog(t, 13.1, 14.1) * (t >= 13.1 ? 1 : 0));
    exit.style.boxShadow = q > 0 && q < 1 ? `0 0 0 ${f1(q * 20)}px color-mix(in oklab, var(--danger) ${Math.round((1 - q) * 55)}%, transparent)` : '';

    for (const it of issues) {
      rise(it.li, easeOut(prog(t, it.at, it.at + 0.45)), 18);
      if (it.view) {
        const mark = it.view.marks[it.row];
        if (mark) it.view.rows[it.row].classList.toggle(`m-${mark}`, t >= it.at);
      }
    }
  }

  // ---------------------------------------------------------------- 3. hook + a blocked commit
  const term3 = $('s3-body');
  const PROMPT = '<span class="t-path">~/shop</span> <span class="t-dollar">$</span> ';
  function promptLine() {
    const d = document.createElement('div');
    d.className = 't-line';
    d.innerHTML = `${PROMPT}<span class="t-cmd"></span><span class="t-caret"></span>`;
    term3.append(d);
    return { el: d, cmd: d.querySelector('.t-cmd'), caret: d.querySelector('.t-caret') };
  }
  function outputLines(lines) {
    const box = document.createElement('div');
    box.innerHTML = lines.join('');
    const els = Array.from(box.children);
    term3.append(...els);
    return els;
  }
  const CPS = 21;
  const CMD1 = 'envkeeper hook install';
  const CMD2 = 'git commit -m "Add payments"';
  const T1 = 16.15;
  const T1done = T1 + CMD1.length / CPS;
  const T2 = 19.6;
  const T2done = T2 + CMD2.length / CPS;
  const T3 = T2done + 0.6;
  const p1 = promptLine();
  const out1 = outputLines(EK.terminal.hook);
  const gap = outputLines(['<div class="t-line"> </div>']);
  const p2 = promptLine();
  const out2 = outputLines(EK.terminal.commit);

  function scene3(t) {
    const o = fade(t, 15.4, 15.75, 23.3, 23.65);
    show($('s3'), o);
    if (o <= 0) return;
    rise($('s3-term'), easeOut(prog(t, 15.45, 16.05)), 50, 0.97);

    p1.cmd.textContent = typed(CMD1, t, T1, CPS);
    p1.caret.style.display = t < T1done + 0.25 ? '' : 'none';
    out1.forEach((el, i) => vis(el, t >= T1done + 0.3 + i * 0.08));
    vis(gap[0], t >= 19.3);
    vis(p2.el, t >= 19.3);
    p2.cmd.textContent = typed(CMD2, t, T2, CPS);
    p2.caret.style.display = t < T2done + 0.2 ? '' : 'none';
    out2.forEach((el, i) => vis(el, t >= T2done + 0.25 + i * 0.045));

    // Liquid Glass badges glide over the terminal text: the text bends at their rims.
    const ok = $('s3-ok');
    show(ok, fade(t, T1done + 0.4, T1done + 0.65, 19.0, 19.3));
    place(ok, lerp(1600, 1010, glide(prog(t, T1done + 0.4, T1done + 1.4))), 244);

    const blocked = $('s3-badge');
    show(blocked, prog(t, T3, T3 + 0.25));
    place(blocked, lerp(1620, 820, glide(prog(t, T3, T3 + 1.3))) - Math.max(0, t - (T3 + 1.3)) * 30, 470);
  }

  // ---------------------------------------------------------------- 4. init
  const inEnv = codeView($('s4-env-code'), EK.init.env);
  const inOut = codeView($('s4-out-code'), EK.init.example);
  $('s4-summary-out').innerHTML = EK.init.summary;

  function scene4(t) {
    const o = fade(t, 23.6, 23.95, 29.35, 29.7);
    show($('s4'), o);
    if (o <= 0) return;
    rise($('s4-env'), easeOut(prog(t, 23.7, 24.3)), 50);
    const ap = pop(prog(t, 24.3, 25.0));
    const arrow = $('s4-arrow');
    arrow.style.opacity = clamp(ap * 2).toFixed(3);
    arrow.style.transform = `scale(${lerp(0.3, 1, ap).toFixed(4)})`;
    rise($('s4-out'), easeOut(prog(t, 24.5, 25.0)), 50);
    rise($('s4-sum-cmd'), easeOut(prog(t, 24.4, 24.8)), 16);

    // The example file is written line by line; each secret value it drops lights up in .env.
    inOut.rows.forEach((row, i) => {
      const ti = 25.0 + i * 0.11;
      const p = easeOut(prog(t, ti, ti + 0.3));
      row.style.opacity = p.toFixed(3);
      row.style.transform = `translateX(${f1((1 - p) * -14)}px)`;
      inOut.nums[i].style.opacity = p.toFixed(3);
      const mark = inOut.marks[i];
      if (mark) row.classList.toggle(`m-${mark}`, t >= ti + 0.15);
      if (mark === 'removed' && inEnv.rows[i]) inEnv.rows[i].classList.toggle('m-err', t >= ti + 0.15);
    });
    rise($('s4-summary-out'), easeOut(prog(t, 26.5, 26.9)), 16);
    rise($('s4-legend'), easeOut(prog(t, 26.9, 27.4)), 16);
  }

  // ---------------------------------------------------------------- 5. platforms
  const cards = Array.from(document.querySelectorAll('#s5 .card'));
  const facts = Array.from(document.querySelectorAll('#s5 .fact'));
  $('rule-count').textContent = String(EK.rules);

  function scene5(t) {
    const o = fade(t, 29.55, 29.9, 32.25, 32.6);
    show($('s5'), o);
    if (o <= 0) return;
    cards.forEach((c, i) => {
      const a = 29.65 + i * 0.12;
      const p = pop(prog(t, a, a + 0.8));
      c.style.opacity = prog(t, a, a + 0.3).toFixed(3);
      c.style.transform = `translateY(${f1((1 - p) * 70)}px) scale(${lerp(0.92, 1, p).toFixed(4)})`;
    });
    facts.forEach((f, i) => {
      const a = 30.3 + i * 0.14;
      const p = pop(prog(t, a, a + 0.8));
      f.style.opacity = prog(t, a, a + 0.25).toFixed(3);
      f.style.transform = `translateY(${f1((1 - p) * 30)}px) scale(${lerp(0.85, 1, p).toFixed(4)})`;
    });
  }

  // ---------------------------------------------------------------- 6. end card
  $('end-url').textContent = `${OWNER}.github.io/envkeeper`;
  $('end-cmd').innerHTML = `or run <b>npx github:${esc(OWNER)}/envkeeper</b>`;
  const endParts = ['.end-logo', '.end-name', '.end-line', '.end-meta', '#end-url', '#end-cmd'].map((s) => document.querySelector(`#s6 ${s}`));

  function scene6(t) {
    const o = prog(t, 32.4, 32.8);
    show($('s6'), o);
    if (o <= 0) return;
    endParts.forEach((el, i) => {
      const a = 32.45 + i * 0.13;
      const p = (i === 0 || i === 4 ? pop : easeOut)(prog(t, a, a + (i === 0 || i === 4 ? 0.9 : 0.5)));
      el.style.opacity = prog(t, a, a + 0.3).toFixed(3);
      el.style.transform = i === 0 || i === 4 ? `scale(${lerp(0.7, 1, p).toFixed(4)})` : `translateY(${f1((1 - p) * 26)}px)`;
    });
    // A highlight slides across the glass, like light over a curved surface.
    const url = $('end-url');
    url.style.setProperty('--mx', `${f1(lerp(-15, 115, easeInOut(prog(t, 33.6, 35.4))))}%`);
    url.style.setProperty('--my', '50%');
  }

  // ---------------------------------------------------------------- captions
  const M = (s) => `<span class="mono">${s}</span>`;
  const CAPS = [
    [0.15, 2.7, 'You paste an API key into your code, just to test something.'],
    [2.7, 5.25, 'One push later, anyone on the internet can read it.'],
    [5.45, 7.55, 'envkeeper catches it before it leaves your computer.'],
    [7.85, 11.3, `Check compares your ${M('.env')} with ${M('.env.example')}.`],
    [11.3, 15.2, 'It flags missing keys, empty secrets and<br>real keys in the example. Exit 1 fails CI.'],
    [15.6, 19.3, 'Install the git hook once.'],
    [19.3, 23.4, 'From then on, a commit with a secret in it is blocked.'],
    [23.8, 26.6, `Init writes a safe ${M('.env.example')} from your ${M('.env')}.`],
    [26.6, 29.45, 'Real values are removed. Safe defaults are kept.'],
    [29.8, 32.3, 'Windows, macOS and Linux. Zero dependencies.'],
  ].map(([a, b, html]) => {
    const el = document.createElement('div');
    el.className = 'cap';
    el.innerHTML = html;
    $('caps').append(el);
    return { a, b, el };
  });

  function captions(t) {
    for (const c of CAPS) {
      const p = fade(t, c.a, c.a + 0.22, c.b - 0.16, c.b);
      c.el.style.opacity = p.toFixed(3);
      c.el.style.visibility = p > 0 ? 'visible' : 'hidden';
      c.el.style.transform = `translateY(${f1((1 - easeOut(prog(t, c.a, c.a + 0.3))) * 16)}px)`;
    }
    $('scrim').style.opacity = String(CAPS.some((c) => t >= c.a && t <= c.b) ? 1 : 0.4);
  }

  // ---------------------------------------------------------------- render
  window.render = function (t) {
    buildLenses();
    scene1(t);
    scene1b(t);
    modes(t);
    scene2(t);
    scene3(t);
    scene4(t);
    scene5(t);
    scene6(t);
    captions(t);
  };

  // Lens sizes depend on the text inside, so build them once the fonts are in.
  void document.body.offsetHeight;
  document.fonts.ready.then(() => window.render(0));
})();
