import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duplicates, isRequiredMarker, parseEnv, toMap } from '../src/parse.js';

const values = (text) => Object.fromEntries(parseEnv(text).entries.map((e) => [e.key, e.value]));

test('basic assignments, export prefix and spacing', () => {
  const v = values('A=1\nexport B=two\n  C = three  \nD=\n');
  assert.deepEqual(v, { A: '1', B: 'two', C: 'three', D: '' });
  const b = parseEnv('export B=two').entries[0];
  assert.equal(b.exported, true);
});

test('unquoted values: inline comments need a space before #', () => {
  const { entries, warnings } = parseEnv('A=hello # greeting\nB=abc#def\nC=#only-comment\n');
  const v = Object.fromEntries(entries.map((e) => [e.key, e.value]));
  assert.equal(v.A, 'hello');
  assert.equal(entries[0].comment, 'greeting');
  assert.equal(v.B, 'abc');
  assert.equal(v.C, '');
  assert.equal(warnings.filter((w) => w.code === 'hash-in-value').length, 1);
  assert.equal(warnings[0].key, 'B');
});

test('the hash-in-value warning never repeats the value (it is often a password)', () => {
  const password = ['Tr0ub', '4dor'].join('');
  const { warnings } = parseEnv(`DB_PASSWORD=${password}#9xQ\n`);
  assert.equal(warnings[0].code, 'hash-in-value');
  assert.ok(!warnings[0].message.includes(password), warnings[0].message);
  assert.ok(!warnings[0].message.includes('9xQ'), warnings[0].message);
});

test('single quotes are literal, double quotes expand escapes', () => {
  const v = values(`S='a\\nb # not a comment'\nD="a\\nb\\t\\"q\\" \\\\ # still value"\nB=\`x 'y' "z"\`\n`);
  assert.equal(v.S, 'a\\nb # not a comment');
  assert.equal(v.D, 'a\nb\t"q" \\ # still value');
  assert.equal(v.B, `x 'y' "z"`);
});

test('multi-line double-quoted values keep their line numbers', () => {
  const text = 'FIRST=1\nCERT="line one\nline two\nline three"\nLAST=2\n';
  const { entries, errors } = parseEnv(text);
  assert.deepEqual(errors, []);
  const cert = entries.find((e) => e.key === 'CERT');
  assert.equal(cert.value, 'line one\nline two\nline three');
  assert.equal(cert.line, 2);
  assert.equal(cert.endLine, 4);
  assert.equal(entries.find((e) => e.key === 'LAST').line, 5);
});

test('quoted value followed by comment or junk', () => {
  const { entries, warnings } = parseEnv('A="x" # note\nB="y" junk\n');
  assert.equal(entries[0].comment, 'note');
  assert.equal(entries[1].value, 'y');
  assert.equal(warnings[0].code, 'text-after-quote');
  assert.equal(warnings[0].line, 2);
});

test('unterminated quote is an error and parsing continues', () => {
  const { entries, errors } = parseEnv('A="oops\nB=fine\n');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'unterminated-quote');
  assert.equal(errors[0].line, 1);
  assert.deepEqual(entries.map((e) => e.key), ['B']);
});

test('CRLF line endings and a byte order mark', () => {
  const parsed = parseEnv('\uFEFFA=1\r\nB="two"\r\n');
  assert.equal(parsed.eol, '\r\n');
  assert.deepEqual(Object.fromEntries(parsed.entries.map((e) => [e.key, e.value])), { A: '1', B: 'two' });
  assert.equal(parsed.entries[0].key, 'A'); // BOM not part of the key
});

test('malformed lines and invalid keys are errors with line numbers', () => {
  const { errors } = parseEnv('GOOD=1\njust some words\nKEY: value\nB@D=1\n');
  assert.deepEqual(
    errors.map((e) => [e.line, e.code]),
    [
      [2, 'malformed-line'],
      [3, 'malformed-line'],
      [4, 'invalid-key'],
    ]
  );
  assert.match(errors[1].message, /KEY=value/);
});

test('lines of a key pasted without quotes are errors that never repeat the line', () => {
  // Base64 lines that end in "=" padding would parse as KEY= with part of the key as the name.
  const alone = ['MIIEvQIBADANBgkq', 'hkiG9w0BAQEFAASCBKcw', '=='].join('');
  const body = ['MIIEvQIBADAN', 'BgkqhkiG9w0BAQEFAASC'].join('');
  const tail = ['Xz5aG9kI2EN6', 'qLm0='].join(''); // short last line: only counts below other key lines
  const text = `A=1\n${alone}\nPRIVATE_KEY=-----BEGIN KEY-----\n${body}\n${tail}\nB=2\nUPPER_CASE_NAME_123==\n`;
  const { entries, errors } = parseEnv(text);
  assert.deepEqual(entries.map((e) => e.key), ['A', 'PRIVATE_KEY', 'B', 'UPPER_CASE_NAME_123']);
  assert.deepEqual(errors.map((e) => [e.line, e.code]), [[2, 'malformed-line'], [4, 'malformed-line'], [5, 'malformed-line']]);
  assert.match(errors[0].message, /key or certificate/);
  for (const e of errors) assert.ok(!e.message.includes('qLm0') && !e.message.includes('BKcw'), e.message);
});

test('keys with dots, dashes or a leading digit are warnings', () => {
  const { entries, warnings } = parseEnv('my.key=1\nmy-key=2\n1KEY=3\nOK_KEY=4\n');
  assert.equal(entries.length, 4);
  assert.deepEqual(warnings.map((w) => w.key), ['my.key', 'my-key', '1KEY']);
});

test('required markers: inline or in the comment block above', () => {
  const text = [
    '# Database connection (required)',
    'DATABASE_URL=',
    '',
    '# required',
    '',
    'NOT_REQUIRED=',
    'API_KEY= # required',
    '# optional, not required',
    'DEBUG=',
  ].join('\n');
  const req = Object.fromEntries(parseEnv(text).entries.map((e) => [e.key, e.required]));
  assert.deepEqual(req, { DATABASE_URL: true, NOT_REQUIRED: false, API_KEY: true, DEBUG: false });
  assert.equal(isRequiredMarker('Required!'), true);
  assert.equal(isRequiredMarker('not required'), false);
});

test('comments, blanks and layout are kept in items', () => {
  const parsed = parseEnv('# top\n\nA=1\n');
  assert.deepEqual(parsed.items.map((i) => i.type), ['comment', 'blank', 'entry']);
  assert.equal(parsed.trailingNewline, true);
  assert.equal(parseEnv('').items.length, 0);
});

test('duplicates and last-wins map', () => {
  const { entries } = parseEnv('A=1\nB=2\nA=3\n');
  assert.equal(toMap(entries).get('A').value, '3');
  const dups = duplicates(entries);
  assert.deepEqual([...dups.keys()], ['A']);
  assert.deepEqual(dups.get('A').map((e) => e.line), [1, 3]);
});
