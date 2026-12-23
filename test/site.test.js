// The website's playground runs the real modules in the browser. These tests keep that true.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { browserModules, buildSite } from '../scripts/site.mjs';
import { checkEnv } from '../src/check.js';
import { makeExample } from '../src/init.js';
import { scanText } from '../src/textscan.js';
import { checkSample, initSample, scanSamples } from '../site/samples.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('website build', () => {
  it('only needs modules without Node.js built-ins', () => {
    const { files, external } = browserModules();
    assert.deepEqual(external, []);
    for (const f of ['check.js', 'init.js', 'parse.js', 'rules.js', 'textscan.js', 'format.js', 'version.js']) {
      assert.ok(files.includes(f), f);
    }
    for (const f of ['scan.js', 'cli.js', 'hook.js']) assert.ok(!files.includes(f), f);
  });

  it('copies exactly those modules, unchanged', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hushpoint-site-'));
    try {
      const files = buildSite({ outDir: out });
      assert.deepEqual(fs.readdirSync(out).sort(), files);
      for (const f of files) {
        assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(path.join(ROOT, 'src', f), 'utf8'));
      }
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  it('rejects a module that imports a Node.js built-in', () => {
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'hushpoint-src-'));
    try {
      fs.writeFileSync(path.join(src, 'a.js'), "import { b } from './b.js';\nexport const a = b;\n");
      fs.writeFileSync(path.join(src, 'b.js'), "import fs from 'node:fs';\nexport const b = fs;\n");
      assert.deepEqual(browserModules(src, ['a.js']).external, [{ file: 'b.js', spec: 'node:fs' }]);
    } finally {
      fs.rmSync(src, { recursive: true, force: true });
    }
  });
});

describe('playground samples', () => {
  it('the check sample shows every kind of drift the page talks about', () => {
    const { env, example } = checkSample();
    const r = checkEnv({ envText: env, exampleText: example });
    const codes = [...r.errors, ...r.warnings].map((i) => i.code).sort();
    assert.deepEqual(codes, ['duplicate-key', 'empty-required', 'missing-key', 'secret-in-example', 'undocumented-key']);
  });

  it('every scan sample has findings, and the decoys are not reported', () => {
    for (const { name, text } of scanSamples()) {
      const findings = scanText(text, { path: name });
      assert.ok(findings.length >= 2, name);
      const lines = text.split('\n');
      for (const f of findings) assert.doesNotMatch(lines[f.line - 1], /process\.env|"postgres"|POSTGRES_PASSWORD|localhost/, name);
    }
  });

  it('init removes every secret from the init sample', () => {
    const { text, kept } = makeExample(initSample(), { keepDefaults: true });
    assert.deepEqual(scanText(text, { codeFile: false }), []);
    assert.deepEqual(kept, ['NODE_ENV', 'PORT', 'LOG_LEVEL']);
  });

  it('the website source contains nothing that looks like a real secret', () => {
    for (const f of ['site/samples.js', 'site/app.js', 'site/index.html']) {
      const file = path.join(ROOT, f);
      if (!fs.existsSync(file)) continue;
      assert.deepEqual(scanText(fs.readFileSync(file, 'utf8'), { path: f }), [], f);
    }
  });
});
