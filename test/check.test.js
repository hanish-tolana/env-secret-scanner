import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkEnv } from '../src/check.js';
import { fake } from './helpers.js';

const run = (envText, exampleText) => checkEnv({ envText, exampleText, envPath: '.env', examplePath: '.env.example' });
const summary = (list) => list.map((i) => `${i.code}:${i.key ?? ''}`);

test('matching files have no issues', () => {
  const r = run('A=1\nB=2\n', 'A=\nB=\n');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.keys, 2);
});

test('missing, undocumented and empty required keys', () => {
  const example = ['# required', 'DATABASE_URL=', 'API_KEY= # required', 'PORT=3000', 'LOG_LEVEL='].join('\n');
  const env = ['DATABASE_URL=postgres://localhost/app', 'API_KEY=', 'PORT=8080', 'EXTRA=1'].join('\n');
  const r = run(env, example);
  assert.deepEqual(summary(r.errors), ['missing-key:LOG_LEVEL', 'empty-required:API_KEY']);
  assert.deepEqual(summary(r.warnings), ['undocumented-key:EXTRA']);
  const missing = r.errors[0];
  assert.match(missing.message, /\.env\.example:5/);
  assert.equal(r.errors[1].line, 2);
});

test('an empty value is fine when the key is not required', () => {
  const r = run('OPTIONAL=\n', 'OPTIONAL=\n');
  assert.deepEqual(r.errors, []);
});

test('duplicates and syntax problems in either file, with line numbers', () => {
  const r = run('A=1\nA=2\nnot valid\nB="open\n', 'A=\nA=\nB=\n');
  assert.deepEqual(summary(r.errors).sort(), ['malformed-line:', 'missing-key:B', 'unterminated-quote:B'].sort());
  assert.deepEqual(
    r.warnings.map((w) => `${w.file}:${w.line}:${w.code}`),
    ['.env:2:duplicate-key', '.env.example:2:duplicate-key']
  );
});

test('real-looking secrets inside the example file are errors', () => {
  const r = run(`TOKEN=x\n`, `TOKEN=${fake.githubToken()}\n`);
  assert.deepEqual(summary(r.errors), ['secret-in-example:']);
  assert.ok(!JSON.stringify(r).includes(fake.githubToken()));
});

test('missing files are reported, not thrown', () => {
  assert.deepEqual(summary(run(null, 'A=\n').errors), ['env-missing:']);
  assert.deepEqual(summary(run('A=1\n', null).errors), ['example-missing:']);
  assert.match(run('A=1\n', null).errors[0].message, /envkeeper init/);
});
