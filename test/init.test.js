import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { isSafeDefault, makeExample } from '../src/init.js';
import { fake, runCli, tmpdir, write } from './helpers.js';

const SOURCE = [
  '# App settings',
  'export NODE_ENV=development',
  'PORT=3000 # http port',
  '',
  '# Database (required)',
  `DATABASE_URL=postgres://app:${['Zx81', 'Kq0Lp2'].join('')}@db.internal/app`,
  `GITHUB_TOKEN=${fake.githubToken()}`,
  `SESSION_SECRET="${fake.password()}"`,
  'CERT="-----line one',
  'line two"',
  'FEATURE_FLAG=true',
  'PORT=4000',
  '',
].join('\n');

test('removes every value but keeps keys, order, comments and exports', () => {
  const { text, keys, kept } = makeExample(SOURCE);
  assert.equal(
    text,
    [
      '# App settings',
      'export NODE_ENV=',
      'PORT= # http port',
      '',
      '# Database (required)',
      'DATABASE_URL=',
      'GITHUB_TOKEN=',
      'SESSION_SECRET=',
      'CERT=',
      'FEATURE_FLAG=',
      '',
    ].join('\n')
  );
  assert.equal(keys, 7);
  assert.deepEqual(kept, []);
});

test('--keep-defaults keeps only values that are clearly not secrets', () => {
  const { text, kept } = makeExample(SOURCE, { keepDefaults: true });
  assert.deepEqual(kept, ['NODE_ENV', 'PORT', 'FEATURE_FLAG']);
  assert.match(text, /^export NODE_ENV=development$/m);
  assert.match(text, /^PORT=3000 # http port$/m);
  assert.match(text, /^DATABASE_URL=$/m);
  assert.match(text, /^GITHUB_TOKEN=$/m);
  assert.match(text, /^SESSION_SECRET=$/m);
  assert.ok(!text.includes(fake.githubToken()));
});

test('isSafeDefault', () => {
  assert.equal(isSafeDefault('PORT', '3000'), true);
  assert.equal(isSafeDefault('LOG_LEVEL', 'info'), true);
  assert.equal(isSafeDefault('API_KEY', 'abc'), false);
  assert.equal(isSafeDefault('URL', `https://user:${['Zx81', 'Kq0Lp2'].join('')}@example.com`), false);
  assert.equal(isSafeDefault('SOMETHING', fake.npm()), false);
  assert.equal(isSafeDefault('BUILD_ID', fake.password() + fake.password()), false);
});

test('comments holding secrets and unparseable lines are not copied', () => {
  const src = `# old token ${fake.githubToken()}\nGOOD=1\nBROKEN="never closed ${fake.password()}\n`;
  const { text } = makeExample(src);
  assert.ok(!text.includes(fake.githubToken()));
  assert.ok(!text.includes(fake.password()));
  assert.match(text, /comment removed by envkeeper/);
  assert.match(text, /^BROKEN=$/m);
});

test('inline comments are copied only when they are clearly comments without secrets', () => {
  const tail = ['3xY', '9pQ'].join('');
  const src = [
    `DB_PASSWORD=Tr0ub4dor#${tail}`,
    `API_KEY=abc # old one: ${fake.stripe()}`,
    `ADMIN_PASSWORD=#${tail}`,
    'PORT=3000 # http port',
    'NAME="x # y" # quoted, so this is a comment',
    '',
  ].join('\n');
  for (const keepDefaults of [false, true]) {
    const { text } = makeExample(src, { keepDefaults });
    assert.ok(!text.includes(tail), text);
    assert.ok(!text.includes(fake.stripe()), text);
    assert.match(text, /^DB_PASSWORD=$/m);
    assert.match(text, /^API_KEY=$/m);
    assert.match(text, /^ADMIN_PASSWORD=$/m);
    assert.match(text, keepDefaults ? /^PORT=3000 # http port$/m : /^PORT= # http port$/m);
    assert.match(text, /# quoted, so this is a comment$/m);
  }
});

test('a line of a pasted private key is not copied as a key name', () => {
  // An unquoted multi-line key: its last base64 line ends with "=" padding.
  const tail = ['Ab+cDe/fGh', 'Ij0123KLmn=='].join('');
  const { text } = makeExample(`PRIVATE_KEY=${fake.privateKeyHeader('')}\nMIIEvQIBADANBgkq\n${tail}\nPORT=1\n`);
  assert.ok(!text.includes(tail.slice(0, 10)), text);
  assert.match(text, /^PORT=$/m);
});

test('a line of a pasted key made only of letters and digits is not copied either', () => {
  // Without "+" or "/", the part before the "=" padding looks like a valid variable name.
  const short = ['Xz5aG9kI', '2qLm0='].join(''); // a short last line below the other key lines
  const full = ['Ab1cDEfGhIj0123', 'KLmnOPq9rS=='].join(''); // a longer line on its own
  const src = `PRIVATE_KEY=${fake.privateKeyHeader('')}\nMIIEvQIBADANBgkqhkiG\n${short}\nPORT=1\n${full}\n`;
  for (const keepDefaults of [false, true]) {
    const { text, keys } = makeExample(src, { keepDefaults });
    assert.ok(!text.includes(full.slice(0, 8)) && !text.includes(short.slice(0, 8)), text);
    assert.equal(text, 'PRIVATE_KEY=\nPORT=\n'.replace('PORT=', keepDefaults ? 'PORT=1' : 'PORT='));
    assert.equal(keys, 2);
  }
});

test('keeps CRLF line endings', () => {
  assert.equal(makeExample('A=1\r\n# c\r\nB=2\r\n').text, 'A=\r\n# c\r\nB=\r\n');
});

test('CLI: writes the file, refuses to overwrite without --force', () => {
  const dir = tmpdir();
  write(dir, '.env', 'A=1\nPORT=3000\n');
  let r = runCli(['init'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Wrote \.env\.example \(2 keys\)/);
  assert.equal(fs.readFileSync(path.join(dir, '.env.example'), 'utf8'), 'A=\nPORT=\n');

  r = runCli(['init', '--keep-defaults'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /already exists/);

  r = runCli(['init', '--keep-defaults', '--force', '--json'], { cwd: dir });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout).keptDefaults, ['A', 'PORT']);
  assert.equal(fs.readFileSync(path.join(dir, '.env.example'), 'utf8'), 'A=1\nPORT=3000\n');

  r = runCli(['init', '--from', 'missing.env', '--out', 'x'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /missing\.env not found/);
});
