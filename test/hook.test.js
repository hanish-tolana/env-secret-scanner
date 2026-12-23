import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { HOOK_MARKER, hookScript, selfCommand } from '../src/hook.js';
import { CLI, canSymlink, fake, git, gitRepo, runCli, tmpdir, write } from './helpers.js';

function tryCommit(repo, message) {
  const res = spawnSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message],
    { cwd: repo, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } }
  );
  return { code: res.status, output: res.stdout + res.stderr };
}

describe('selfCommand', () => {
  test('node + script path', () => {
    const cmd = selfCommand({ execPath: '/usr/bin/node', cliPath: '/opt/hushpoint/bin/hushpoint.js' });
    assert.equal(cmd, '"/usr/bin/node" "/opt/hushpoint/bin/hushpoint.js"');
  });
  test('compiled single binary', () => {
    assert.equal(selfCommand({ execPath: '/usr/local/bin/hushpoint', cliPath: null }), '"/usr/local/bin/hushpoint"');
    assert.equal(selfCommand({ execPath: '/usr/local/bin/hushpoint', cliPath: '/$bunfs/root/x' }), '"/usr/local/bin/hushpoint"');
  });
  test('npx cache paths fall back to npx', () => {
    const cmd = selfCommand({ execPath: '/usr/bin/node', cliPath: '/home/u/.npm/_npx/abc/node_modules/hushpoint/bin/hushpoint.js' });
    assert.match(cmd, /^npx --yes github:/);
  });
  test('special characters are quoted for sh', () => {
    assert.equal(selfCommand({ execPath: '/opt/my "tools"/hushpoint', cliPath: null }), '"/opt/my \\"tools\\"/hushpoint"');
  });
  test('script content', () => {
    const script = hookScript('"x"');
    assert.ok(script.startsWith('#!/bin/sh\n'));
    assert.ok(script.includes(HOOK_MARKER));
    assert.ok(script.includes('"x" scan --staged\n'));
    assert.ok(!script.includes('\r'));
  });
});

describe('hook install / uninstall (end to end with git commit)', () => {
  test('blocks a commit with a secret, allows it after uninstall', () => {
    const repo = gitRepo();
    let r = runCli(['hook', 'install'], { cwd: repo });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /Installed pre-commit hook/);
    const hookFile = path.join(repo, '.git', 'hooks', 'pre-commit');
    const content = fs.readFileSync(hookFile, 'utf8');
    assert.ok(content.includes(HOOK_MARKER));
    assert.ok(content.includes(path.basename(CLI)));

    write(repo, 'clean.txt', 'hello\n');
    git(repo, 'add', 'clean.txt');
    assert.equal(tryCommit(repo, 'clean').code, 0);

    write(repo, 'leak.txt', `${fake.npm()}\n`);
    git(repo, 'add', 'leak.txt');
    const blocked = tryCommit(repo, 'leak');
    assert.notEqual(blocked.code, 0);
    assert.match(blocked.output, /npm access token/);
    assert.match(blocked.output, /Commit blocked by hushpoint/);

    r = runCli(['hook', 'uninstall'], { cwd: repo });
    assert.equal(r.code, 0);
    assert.match(r.stdout, /Removed/);
    assert.equal(fs.existsSync(hookFile), false);
    assert.equal(tryCommit(repo, 'leak').code, 0);

    r = runCli(['hook', 'uninstall'], { cwd: repo });
    assert.match(r.stdout, /nothing to do/);
  });

  test('installing twice refreshes our own hook', () => {
    const repo = gitRepo();
    assert.equal(runCli(['hook', 'install'], { cwd: repo }).code, 0);
    const r = runCli(['hook', 'install'], { cwd: repo });
    assert.equal(r.code, 0);
    assert.match(r.stdout, /Updated pre-commit hook/);
  });

  test('respects core.hooksPath', () => {
    const repo = gitRepo();
    git(repo, 'config', 'core.hooksPath', '.githooks');
    const r = runCli(['hook', 'install', '--json'], { cwd: repo });
    assert.equal(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(fs.realpathSync.native(path.dirname(out.path)), fs.realpathSync.native(path.join(repo, '.githooks')));
    assert.ok(fs.readFileSync(path.join(repo, '.githooks', 'pre-commit'), 'utf8').includes(HOOK_MARKER));
  });

  test('never replaces a foreign hook without --force, and restores it on uninstall', () => {
    const repo = gitRepo();
    const hookFile = path.join(repo, '.git', 'hooks', 'pre-commit');
    fs.mkdirSync(path.dirname(hookFile), { recursive: true });
    fs.writeFileSync(hookFile, '#!/bin/sh\necho mine\n');

    let r = runCli(['hook', 'install'], { cwd: repo });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /already exists/);
    assert.match(r.stderr, /scan --staged/);
    assert.equal(fs.readFileSync(hookFile, 'utf8'), '#!/bin/sh\necho mine\n');

    r = runCli(['hook', 'install', '--force'], { cwd: repo });
    assert.equal(r.code, 0);
    assert.match(r.stdout, /previous hook was saved/);
    assert.ok(fs.readFileSync(hookFile, 'utf8').includes(HOOK_MARKER));

    r = runCli(['hook', 'uninstall'], { cwd: repo });
    assert.match(r.stdout, /previous pre-commit hook was restored/);
    assert.equal(fs.readFileSync(hookFile, 'utf8'), '#!/bin/sh\necho mine\n');
  });

  test('--force over a hook that is a symbolic link keeps the script it points to', { skip: !canSymlink && 'needs symlink rights' }, () => {
    const repo = gitRepo();
    const shared = write(repo, 'scripts/pre-commit', '#!/bin/sh\necho shared\n');
    const hookFile = path.join(repo, '.git', 'hooks', 'pre-commit');
    fs.mkdirSync(path.dirname(hookFile), { recursive: true });
    fs.symlinkSync(shared, hookFile, 'file');
    assert.equal(runCli(['hook', 'install', '--force'], { cwd: repo }).code, 0);
    assert.equal(fs.readFileSync(shared, 'utf8'), '#!/bin/sh\necho shared\n'); // was overwritten
    assert.ok(!fs.lstatSync(hookFile).isSymbolicLink());
    assert.ok(fs.readFileSync(hookFile, 'utf8').includes(HOOK_MARKER));
    assert.equal(runCli(['hook', 'uninstall'], { cwd: repo }).code, 0);
    assert.ok(fs.lstatSync(hookFile).isSymbolicLink()); // the link itself is back
  });

  test('--force over a hook that is a hard link leaves the other name alone', () => {
    const repo = gitRepo();
    const shared = write(repo, 'scripts/pre-commit', '#!/bin/sh\necho shared\n');
    const hookFile = path.join(repo, '.git', 'hooks', 'pre-commit');
    fs.mkdirSync(path.dirname(hookFile), { recursive: true });
    fs.linkSync(shared, hookFile);
    assert.equal(runCli(['hook', 'install', '--force'], { cwd: repo }).code, 0);
    assert.equal(fs.readFileSync(shared, 'utf8'), '#!/bin/sh\necho shared\n');
    assert.equal(runCli(['hook', 'uninstall'], { cwd: repo }).code, 0);
    assert.equal(fs.readFileSync(hookFile, 'utf8'), '#!/bin/sh\necho shared\n');
  });

  test('outside a git repository is a usage error', () => {
    const r = runCli(['hook', 'install'], { cwd: tmpdir() });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /not inside a git repository/);
  });

  test('bad hook action', () => {
    const r = runCli(['hook', 'instal'], { cwd: gitRepo() });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /unknown hook action/);
  });
});
