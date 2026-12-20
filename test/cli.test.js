import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main, parseArgs } from '../src/cli.js';
import { VERSION } from '../src/version.js';
import { fake, git, gitRepo, runCli, tmpdir, write } from './helpers.js';

const pkg = JSON.parse(
  fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')
);

describe('basics', () => {
  test('version matches package.json', () => {
    assert.equal(VERSION, pkg.version);
    for (const flag of ['--version', '-v']) {
      const r = runCli([flag]);
      assert.equal(r.code, 0);
      assert.equal(r.stdout.trim(), pkg.version);
    }
  });

  test('help', () => {
    let r = runCli(['--help']);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /Usage:/);
    r = runCli(['check', '--help']);
    assert.match(r.stdout, /Usage: envkeeper check/);
    r = runCli(['help', 'scan']);
    assert.match(r.stdout, /Usage: envkeeper scan/);
    r = runCli([]);
    assert.equal(r.code, 2);
    assert.match(r.stdout, /Usage:/);
  });

  test('usage errors exit with 2 and suggest fixes', () => {
    let r = runCli(['chek']);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /did you mean "check"/);
    r = runCli(['check', '--strct']);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /did you mean --strict/);
    r = runCli(['check', '--env']);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /--env needs a value/);
    r = runCli(['check', 'extra']);
    assert.equal(r.code, 2);
    r = runCli(['init', '--force=yes']);
    assert.equal(r.code, 2);
    // an empty value, e.g. from an unset variable, must not fall back to .env
    for (const args of [['check', '--env='], ['check', '--env', ''], ['init', '--out=']]) {
      r = runCli(args);
      assert.equal(r.code, 2, args.join(' '));
      assert.match(r.stderr, /needs a value/);
    }
  });

  test('parseArgs supports --name=value and values before the command', () => {
    assert.deepEqual(parseArgs(['--env=.env.test', 'check', '--strict']), {
      command: 'check',
      opts: { env: '.env.test', strict: true },
      positionals: [],
    });
    assert.deepEqual(parseArgs(['--env', 'x', 'check']).command, 'check');
    assert.deepEqual(parseArgs(['scan', '--', '--weird-file']).positionals, ['--weird-file']);
  });
});

describe('check', () => {
  test('exit codes and output', () => {
    const dir = tmpdir();
    write(dir, '.env.example', '# required\nA=\nB=\n');
    write(dir, '.env', 'A=1\nB=2\n');
    let r = runCli(['check'], { cwd: dir });
    assert.equal(r.code, 0, r.stdout);
    assert.match(r.stdout, /\.env matches \.env\.example \(2 keys\)/);

    write(dir, '.env', 'A=1\nB=2\nC=3\n');
    r = runCli(['check'], { cwd: dir });
    assert.equal(r.code, 0); // warnings only
    assert.match(r.stdout, /C is not documented/);
    r = runCli(['check', '--strict'], { cwd: dir });
    assert.equal(r.code, 1);

    write(dir, '.env', 'A=\n');
    r = runCli(['check', '--json'], { cwd: dir });
    assert.equal(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, false);
    assert.deepEqual(out.errors.map((e) => e.code), ['missing-key', 'empty-required']);
  });

  test('--env and --example pick other files', () => {
    const dir = tmpdir();
    write(dir, 'config/test.env', 'X=1\n');
    write(dir, 'config/template.env', 'X=\n');
    const r = runCli(['check', '--env', 'config/test.env', '--example=config/template.env'], { cwd: dir });
    assert.equal(r.code, 0, r.stdout);
  });
});

describe('scan', () => {
  test('exit 0 when clean, 1 with findings; --json never prints the secret', () => {
    const dir = tmpdir();
    write(dir, 'a.txt', 'nothing\n');
    let r = runCli(['scan'], { cwd: dir });
    assert.equal(r.code, 0);
    assert.match(r.stdout, /No secrets found \(1 file scanned\)/);

    const token = fake.githubToken();
    write(dir, 'b.txt', `token: ${token}\n`);
    r = runCli(['scan'], { cwd: dir });
    assert.equal(r.code, 1);
    assert.match(r.stdout, /1 possible secret in 1 file/);
    assert.match(r.stdout, /b\.txt/);
    assert.ok(!r.stdout.includes(token));

    r = runCli(['scan', '--json'], { cwd: dir });
    assert.equal(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.equal(out.findings.length, 1);
    assert.deepEqual(Object.keys(out.findings[0]).sort(), ['column', 'description', 'line', 'path', 'preview', 'rule']);
    assert.ok(!r.stdout.includes(token));
  });

  test('--staged in a repository; env warnings only fail with --strict', () => {
    const repo = gitRepo();
    write(repo, '.env', 'A=1\n');
    write(repo, 'ok.txt', 'fine\n');
    git(repo, 'add', 'ok.txt');
    let r = runCli(['scan'], { cwd: repo });
    assert.equal(r.code, 0);
    assert.match(r.stdout, /\.env is not ignored by git/);
    r = runCli(['scan', '--strict'], { cwd: repo });
    assert.equal(r.code, 1);
    r = runCli(['scan', '--staged', '--json'], { cwd: repo });
    assert.equal(r.code, 0, r.stdout);
    assert.equal(JSON.parse(r.stdout).filesScanned, 1);
  });

  test('--staged outside git is a usage error', () => {
    const r = runCli(['scan', '--staged'], { cwd: tmpdir() });
    assert.equal(r.code, 2);
  });
});

describe('colors', () => {
  const capture = (isTTY) => {
    let text = '';
    return { stream: { isTTY, write: (s) => (text += s) }, get text() { return text; } };
  };

  test('off for pipes and with NO_COLOR / --no-color, on with FORCE_COLOR', async () => {
    const dir = tmpdir();
    write(dir, '.env', 'A=1\n');
    write(dir, '.env.example', 'A=\n');
    const esc = /\x1b\[/;

    let out = capture(false);
    await main(['check'], { cwd: dir, stdout: out.stream, env: {} });
    assert.doesNotMatch(out.text, esc);

    out = capture(true);
    await main(['check'], { cwd: dir, stdout: out.stream, env: {} });
    assert.match(out.text, esc);

    out = capture(true);
    await main(['check'], { cwd: dir, stdout: out.stream, env: { NO_COLOR: '1' } });
    assert.doesNotMatch(out.text, esc);

    out = capture(true);
    await main(['check', '--no-color'], { cwd: dir, stdout: out.stream, env: {} });
    assert.doesNotMatch(out.text, esc);

    out = capture(false);
    await main(['check'], { cwd: dir, stdout: out.stream, env: { FORCE_COLOR: '1' } });
    assert.match(out.text, esc);
  });
});

describe('package', () => {
  test('bin and files are set up for npx', () => {
    assert.equal(pkg.bin.envkeeper, 'bin/envkeeper.js');
    assert.ok(pkg.files.includes('bin') && pkg.files.includes('src'));
    const bin = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'envkeeper.js'), 'utf8');
    assert.ok(bin.startsWith('#!/usr/bin/env node\n'));
    assert.deepEqual(pkg.dependencies ?? {}, {});
  });
});
