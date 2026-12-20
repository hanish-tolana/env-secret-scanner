// Test helpers. Fake secrets are generated at runtime from pieces, so this repository
// never contains a string that looks like a real credential (GitHub push protection
// would otherwise block pushes, and scanners would flag the repo itself).

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Never let tests discover a git repository that happens to contain the temp folder.
process.env.GIT_CEILING_DIRECTORIES = fs.realpathSync(os.tmpdir());

export const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'envkeeper.js');

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const UPPER_NUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const HEX = '0123456789abcdef';

/** Deterministic pseudo-random string (mulberry32), so tests are repeatable. */
export function rand(length, alphabet = ALNUM, seed = length * 7919) {
  let a = seed >>> 0;
  let out = '';
  for (let i = 0; i < length; i++) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    out += alphabet[Math.floor(r * alphabet.length)];
  }
  return out;
}

const j = (...parts) => parts.join('');

/** Builders for fake credentials of every supported kind. */
export const fake = {
  awsKeyId: () => j('AK', 'IA', rand(16, UPPER_NUM, 11)),
  awsSecret: () => {
    // 40 chars, guaranteed mixed case + digits
    const body = rand(37, ALNUM + '/+', 12);
    return j('Aa1', body);
  },
  githubToken: (kind = 'p') => j('gh', kind, '_', rand(36, ALNUM, 13)),
  githubFineGrained: () => j('github', '_pat_', rand(22, ALNUM, 14), '_', rand(59, ALNUM, 15)),
  gitlab: () => j('gl', 'pat-', rand(20, ALNUM, 16)),
  slackToken: () => j('xo', 'xb-', rand(12, '0123456789', 17), '-', rand(24, ALNUM, 18)),
  slackAppToken: () => j('xa', 'pp-1-A', rand(10, UPPER_NUM, 36), '-', rand(13, '0123456789', 37), '-', rand(64, HEX, 38)),
  slackWebhook: () => j('https://hooks.', 'slack.com/services/T', rand(10, UPPER_NUM, 19), '/B', rand(10, UPPER_NUM, 20), '/', rand(24, ALNUM, 21)),
  stripe: (prefix = 'sk') => j(prefix, '_li', 've_', rand(24, ALNUM, 22)),
  google: () => j('AI', 'za', rand(35, ALNUM + '_-', 23)),
  openai: () => j('s', 'k-', 'proj-', 'Ab1', rand(45, ALNUM, 24)),
  openaiLegacy: () => j('s', 'k-', 'Zz9', rand(45, ALNUM, 25)),
  anthropic: () => j('s', 'k-', 'ant-', 'api03-', rand(80, ALNUM + '_-', 26)),
  twilioKey: () => j('S', 'K', 'a1', rand(30, HEX, 27)),
  twilioToken: () => j('f0', rand(30, HEX, 28)),
  sendgrid: () => j('S', 'G.', rand(22, ALNUM, 29), '.', rand(43, ALNUM, 30)),
  npm: () => j('np', 'm_', rand(36, ALNUM, 31)),
  jwt: () => j('ey', 'J', rand(20, ALNUM, 32), '.', 'ey', 'J', rand(30, ALNUM, 33), '.', rand(43, ALNUM + '_-', 34)),
  privateKeyHeader: (kind = 'RSA ') => j('-----BEGIN ', kind, 'PRIV', 'ATE KEY-----'),
  // The first base64 line of a private key without its header: the fixed DER prefix of each kind.
  privateKeyBody: (kind = 'pkcs8') =>
    ({
      pkcs8: j('MIIEvQ', 'IBADANBgkqhkiG9w0BAQEFAASC'),
      pkcs1: j('MIIEpA', 'IBAAKCAQEA'),
      ec: j('MHcC', 'AQEEI'),
      ed25519: j('MC4C', 'AQAwBQYDK2Vw'),
      openssh: j('b3BlbnNz', 'aC1rZXktdjE', 'AAAAA'),
    })[kind] + rand(40, ALNUM + '+/', 39),
  password: () => j('Q7v', rand(17, ALNUM + '!@%^&*', 35)),
};

export function tmpdir(prefix = 'envkeeper-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Symbolic links need developer mode or admin rights on Windows; tests that need one skip without. */
export const canSymlink = (() => {
  const dir = tmpdir('envkeeper-link-');
  try {
    fs.writeFileSync(path.join(dir, 'target'), '');
    fs.symlinkSync(path.join(dir, 'target'), path.join(dir, 'link'), 'file');
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();

export function write(dir, rel, content) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

export function git(dir, ...args) {
  return execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
    { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }
  );
}

export function gitRepo() {
  const dir = tmpdir('envkeeper-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  return dir;
}

/** Run the real CLI in a child process. */
export function runCli(args, { cwd, env = {} } = {}) {
  const childEnv = { ...process.env, NO_COLOR: '1' };
  delete childEnv.FORCE_COLOR;
  Object.assign(childEnv, env);
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: childEnv });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}
