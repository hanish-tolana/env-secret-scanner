import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { isPrivateEnvFile, makeIgnore, MAX_FILE_BYTES, scanProject } from '../src/scan.js';
import { canSymlink, fake, git, gitRepo, tmpdir, write } from './helpers.js';

const rules = (result) => result.findings.map((f) => `${f.path}:${f.rule}`).sort();
const codes = (result) => result.problems.map((p) => `${p.path}:${p.code}`).sort();

describe('private env file names', () => {
  test('which files count as private', () => {
    for (const f of ['.env', '.env.local', '.env.production.local', 'apps/web/.env']) assert.equal(isPrivateEnvFile(f), true, f);
    for (const f of ['.env.example', '.env.sample', '.env.template', '.env.production', 'env', 'x.env']) assert.equal(isPrivateEnvFile(f), false, f);
  });
});

describe('.envkeeperignore matching', () => {
  const ignored = makeIgnore(['# comment', 'fixtures/', '*.snap', '/docs/example.md', 'test/**/data.txt', '!keep.snap'].join('\n'));
  test('patterns', () => {
    assert.equal(ignored('fixtures/a.txt'), true);
    assert.equal(ignored('src/fixtures/deep/a.txt'), true);
    assert.equal(ignored('a.snap'), true);
    assert.equal(ignored('src/b.snap'), true);
    assert.equal(ignored('keep.snap'), false);
    assert.equal(ignored('docs/example.md'), true);
    assert.equal(ignored('src/docs/example.md'), false);
    assert.equal(ignored('test/data.txt'), true);
    assert.equal(ignored('test/a/b/data.txt'), true);
    assert.equal(ignored('src/index.js'), false);
  });
});

describe('scanning a folder that is not a git repository', () => {
  test('walks files, skips node_modules, private .env files and binaries', () => {
    const dir = tmpdir();
    write(dir, 'src/config.js', `export const token = "${fake.githubToken()}";\n`);
    write(dir, 'node_modules/pkg/index.js', `const k = "${fake.githubToken()}";\n`);
    write(dir, '.env', `GITHUB_TOKEN=${fake.githubToken()}\n`);
    fs.writeFileSync(path.join(dir, 'image.bin'), Buffer.from([0, 1, 2, 3, 0, 5]));
    write(dir, 'clean.md', 'nothing to see\n');
    const result = scanProject({ cwd: dir });
    assert.deepEqual(rules(result), ['src/config.js:github-token']);
    assert.equal(result.git, false);
    assert.deepEqual(result.skipped.map((s) => s.reason), ['binary']);
  });

  test('explicit file paths are always scanned, even private .env files', () => {
    const dir = tmpdir();
    write(dir, '.env', `GITHUB_TOKEN=${fake.githubToken()}\n`);
    const result = scanProject({ cwd: dir, paths: ['.env'] });
    assert.deepEqual(rules(result), ['.env:github-token']);
  });

  test('missing path is a usage error', () => {
    assert.throws(() => scanProject({ cwd: tmpdir(), paths: ['nope.txt'] }), /no such file/);
  });

  test('files over 1 MB are skipped', () => {
    const dir = tmpdir();
    write(dir, 'big.txt', 'a'.repeat(MAX_FILE_BYTES + 1));
    const result = scanProject({ cwd: dir });
    assert.equal(result.filesScanned, 0);
    assert.deepEqual(result.skipped, [{ path: 'big.txt', reason: 'larger than 1 MB' }]);
  });

  test('UTF-16 text with a byte order mark is scanned, not skipped as binary', () => {
    // Windows PowerShell 5 writes UTF-16 LE for `echo TOKEN=... > file`.
    const dir = tmpdir();
    const text = `TOKEN=${fake.githubToken()}\r\n`;
    fs.writeFileSync(path.join(dir, 'le.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
    fs.writeFileSync(path.join(dir, 'be.txt'), Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]));
    fs.writeFileSync(path.join(dir, 'fake-bom.bin'), Buffer.from([0xff, 0xfe, 0, 0, 0, 0, 1, 2]));
    const result = scanProject({ cwd: dir });
    assert.deepEqual(rules(result), ['be.txt:github-token', 'le.txt:github-token']);
    assert.equal(result.findings[0].column, 'TOKEN='.length + 1);
    assert.deepEqual(result.skipped, [{ path: 'fake-bom.bin', reason: 'binary' }]);
  });

  test('.envkeeperignore and envkeeper:allow suppress findings', () => {
    const dir = tmpdir();
    write(dir, '.envkeeperignore', 'fixtures/\n');
    write(dir, 'fixtures/sample.txt', `${fake.npm()}\n`);
    write(dir, 'src/a.txt', `${fake.npm()} envkeeper:allow\n${fake.sendgrid()}\n`);
    const result = scanProject({ cwd: dir });
    assert.deepEqual(rules(result), ['src/a.txt:sendgrid-api-key']);
    assert.equal(result.findings[0].line, 2);
  });
});

describe('scanning a git repository', () => {
  test('scans tracked and untracked files but not ignored ones', () => {
    const repo = gitRepo();
    write(repo, '.gitignore', 'build/\n');
    write(repo, 'tracked.txt', `${fake.npm()}\n`);
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    write(repo, 'untracked.txt', `${fake.gitlab()}\n`);
    write(repo, 'build/out.txt', `${fake.npm()}\n`);
    const result = scanProject({ cwd: repo });
    assert.deepEqual(rules(result), ['tracked.txt:npm-token', 'untracked.txt:gitlab-token']);
  });

  test('warns about .env files that are tracked or not ignored', () => {
    const repo = gitRepo();
    write(repo, '.env.local', 'A=1\n');
    git(repo, 'add', '.env.local');
    git(repo, 'commit', '-q', '-m', 'oops');
    write(repo, '.env', 'B=2\n');
    write(repo, '.env.example', 'B=\n');
    const result = scanProject({ cwd: repo });
    assert.deepEqual(codes(result), ['.env.local:env-file-tracked', '.env:env-file-not-ignored']);
    const levels = Object.fromEntries(result.problems.map((p) => [p.code, p.level]));
    assert.deepEqual(levels, { 'env-file-tracked': 'error', 'env-file-not-ignored': 'warning' });
  });

  test('no env warnings when .env is ignored', () => {
    const repo = gitRepo();
    write(repo, '.gitignore', '.env\n');
    write(repo, '.env', `TOKEN=${fake.githubToken()}\n`);
    const result = scanProject({ cwd: repo });
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.findings, []);
  });

  test('symbolic links are not followed out of the project, unless named', { skip: !canSymlink && 'needs symlink rights' }, () => {
    const outside = tmpdir();
    write(outside, 'secret.txt', `${fake.npm()}\n`);
    const repo = gitRepo();
    write(repo, 'ok.txt', 'fine\n');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(repo, 'tracked-link.txt'), 'file');
    git(repo, 'add', '.');
    // git stores a link as the path it points to, which is what --staged scans
    let result = scanProject({ cwd: repo, staged: true });
    assert.deepEqual(result.findings, []);
    assert.equal(result.filesScanned, 2);
    git(repo, 'commit', '-q', '-m', 'links');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(repo, 'untracked-link.txt'), 'file');
    result = scanProject({ cwd: repo });
    assert.deepEqual(result.findings, []);
    assert.equal(result.filesScanned, 1);
    result = scanProject({ cwd: repo, paths: ['tracked-link.txt'] });
    assert.deepEqual(rules(result), ['tracked-link.txt:npm-token']);
  });

  test('a named folder that is a link (or junction) to somewhere else', () => {
    const outside = tmpdir();
    write(outside, 'inner.txt', `${fake.npm()}\n`);
    const repo = gitRepo();
    fs.symlinkSync(outside, path.join(repo, 'linked'), 'junction'); // no special rights needed
    const result = scanProject({ cwd: repo, paths: ['linked'] });
    assert.deepEqual(result.findings.map((f) => f.rule), ['npm-token']);
  });

  test('paths are shown relative to the current folder', () => {
    const repo = gitRepo();
    write(repo, 'pkg/sub/a.txt', `${fake.npm()}\n`);
    const result = scanProject({ cwd: path.join(repo, 'pkg') });
    assert.deepEqual(rules(result), ['sub/a.txt:npm-token']);
    const only = scanProject({ cwd: repo, paths: ['pkg'] });
    assert.deepEqual(rules(only), ['pkg/sub/a.txt:npm-token']);
  });
});

describe('--staged', () => {
  test('scans exactly the staged content, not the working copy', () => {
    const repo = gitRepo();
    write(repo, 'a.txt', `${fake.npm()}\n`);
    git(repo, 'add', 'a.txt');
    // the working copy is cleaned after staging: the staged blob still has the secret
    write(repo, 'a.txt', 'clean now\n');
    // a secret that is not staged is ignored
    write(repo, 'b.txt', `${fake.gitlab()}\n`);
    const result = scanProject({ cwd: repo, staged: true });
    assert.deepEqual(rules(result), ['a.txt:npm-token']);
    assert.equal(result.filesScanned, 1);
  });

  test('a staged private .env file is an error', () => {
    const repo = gitRepo();
    write(repo, '.env', 'A=1\n');
    git(repo, 'add', '.env');
    const result = scanProject({ cwd: repo, staged: true });
    assert.deepEqual(codes(result), ['.env:env-file-staged']);
  });

  test('deleted files and ignore rules', () => {
    const repo = gitRepo();
    write(repo, 'gone.txt', 'x\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    git(repo, 'rm', '-q', 'gone.txt');
    write(repo, '.envkeeperignore', 'fixtures/**\n');
    write(repo, 'fixtures/f.txt', `${fake.npm()}\n`);
    git(repo, 'add', '.');
    const result = scanProject({ cwd: repo, staged: true });
    assert.deepEqual(result.findings, []);
  });

  test('outside a repository it is a usage error', () => {
    assert.throws(() => scanProject({ cwd: tmpdir(), staged: true }), /git repository/);
  });

  test('a staged file whose name looks like ":<stage>:<path>" is still scanned', (t) => {
    // git show :1:x means "stage 1 of x"; the file "1:x" was skipped without a word.
    const repo = gitRepo();
    const sha = git(repo, 'hash-object', '-w', write(tmpdir(), 'blob.txt', `${fake.npm()}\n`)).trim();
    try {
      git(repo, 'update-index', '--add', '--cacheinfo', `100644,${sha},1:leak.txt`);
    } catch {
      return t.skip('this file system does not allow ":" in file names');
    }
    assert.deepEqual(rules(scanProject({ cwd: repo, staged: true })), ['1:leak.txt:npm-token']);
  });
});
