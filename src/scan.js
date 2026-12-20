// Find secrets in text and files, including what is staged for the next git commit.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isCodeFile, isPrivateEnvFile, scanText } from './textscan.js';

export { isCodeFile, isPrivateEnvFile, scanText };

export const MAX_FILE_BYTES = 1024 * 1024;
const SKIP_DIRS = new Set([
  '.git', 'node_modules', '.hg', '.svn', 'vendor', '.venv', 'venv', '__pycache__', '.next',
  '.nuxt', '.cache', '.parcel-cache', 'coverage', '.terraform',
]);

// ---------------------------------------------------------------- git helpers

export function git(args, cwd, options = {}) {
  return execFileSync('git', args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
    encoding: options.encoding ?? 'utf8',
    windowsHide: true,
  });
}

/** Absolute path of the repository root, or null when not inside a git work tree. */
export function gitRoot(cwd) {
  try {
    const out = git(['rev-parse', '--show-toplevel'], cwd).trim();
    return out ? realpath(path.resolve(out)) : null;
  } catch {
    return null;
  }
}

/** Resolve symlinks and short (8.3) names so paths from git and from the OS compare equal. */
export function realpath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

const splitZ = (out) => out.split('\0').filter(Boolean);

// ---------------------------------------------------------------- ignore file

/** Convert one gitignore-style glob to a RegExp tested against a posix relative path. */
function globToRegExp(glob) {
  let g = glob;
  const anchored = g.startsWith('/') || g.slice(0, -1).includes('/');
  g = g.replace(/^\//, '').replace(/\/$/, '');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === '*') {
      if (g[i + 1] === '*') {
        const slashAfter = g[i + 2] === '/';
        re += slashAfter ? '(?:.*/)?' : '.*';
        i += slashAfter ? 2 : 1;
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if ('\\^$+.()|{}[]'.includes(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
  }
  return new RegExp((anchored ? '^' : '^(?:.*/)?') + re + '$');
}

/** Load `.envkeeperignore` from `root`. Returns a predicate (relPosixPath) => ignored. */
export function loadIgnore(root) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(root, '.envkeeperignore'), 'utf8');
  } catch {
    return () => false;
  }
  return makeIgnore(text);
}

export function makeIgnore(text) {
  const rules = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    const glob = negate ? line.slice(1) : line;
    if (!glob) continue;
    rules.push({ negate, re: globToRegExp(glob) });
  }
  return (relPath) => {
    const p = String(relPath).replace(/\\/g, '/').replace(/^\.\//, '');
    const parts = p.split('/');
    const candidates = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
    let ignored = false;
    for (const rule of rules) {
      if (candidates.some((c) => rule.re.test(c))) ignored = !rule.negate;
    }
    return ignored;
  };
}

// ---------------------------------------------------------------- file discovery

function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

/**
 * The text of a file, or null for a binary file. UTF-16 with a byte order mark is text too:
 * Windows PowerShell writes it (`echo TOKEN=… > config.txt`), and its zero bytes look binary.
 */
export function decodeText(buf) {
  let text = null;
  if (buf[0] === 0xff && buf[1] === 0xfe) text = buf.subarray(2).toString('utf16le');
  else if (buf[0] === 0xfe && buf[1] === 0xff) text = Buffer.from(buf.subarray(2, buf.length - (buf.length % 2))).swap16().toString('utf16le');
  else return isBinary(buf) ? null : buf.toString('utf8');
  return text.includes('\0') ? null : text;
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(full, out);
    } else if (e.isFile() && !isPrivateEnvFile(e.name)) {
      out.push(full);
    }
  }
}

const toPosix = (p) => p.split(path.sep).join('/');

/**
 * Scan files for secrets.
 * @param {{cwd?: string, paths?: string[], staged?: boolean}} options
 */
export function scanProject(options = {}) {
  const cwd = realpath(path.resolve(options.cwd || process.cwd()));
  const paths = options.paths || [];
  const root = gitRoot(cwd);
  const base = root || cwd;
  const ignored = loadIgnore(base);
  const result = { root: base, git: Boolean(root), filesScanned: 0, skipped: [], findings: [], problems: [] };

  const rel = (abs) => toPosix(path.relative(base, abs)) || '.';
  const display = (abs) => toPosix(path.relative(cwd, abs)) || path.basename(abs);

  const scanBuffer = (abs, buf) => {
    const relPath = rel(abs);
    if (ignored(relPath)) return;
    if (buf.length > MAX_FILE_BYTES) {
      result.skipped.push({ path: display(abs), reason: 'larger than 1 MB' });
      return;
    }
    const text = decodeText(buf);
    if (text === null) {
      result.skipped.push({ path: display(abs), reason: 'binary' });
      return;
    }
    result.filesScanned++;
    result.findings.push(...scanText(text, { path: display(abs) }));
  };

  if (options.staged) {
    if (!root) throw new UsageError('--staged only works inside a git repository');
    const staged = splitZ(git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'], root));
    const filters = paths.map((p) => path.resolve(cwd, p));
    for (const file of staged) {
      const abs = path.resolve(root, file);
      if (filters.length && !filters.some((f) => abs === f || abs.startsWith(f + path.sep))) continue;
      if (ignored(file)) continue;
      if (isPrivateEnvFile(file)) {
        result.problems.push({
          level: 'error',
          code: 'env-file-staged',
          path: display(abs),
          message: 'is staged for commit; unstage it with: git restore --staged ' + JSON.stringify(file),
        });
      }
      // ":0:" names stage 0 explicitly; with just ":", a file called "1:x" would mean stage 1 of "x".
      const blob = ':0:' + file;
      let size = 0;
      try {
        size = Number(git(['cat-file', '-s', blob], root).trim());
      } catch {
        continue; // e.g. a submodule
      }
      if (size > MAX_FILE_BYTES) {
        result.skipped.push({ path: display(abs), reason: 'larger than 1 MB' });
        continue;
      }
      const buf = git(['cat-file', 'blob', blob], root, { encoding: 'buffer' });
      scanBuffer(abs, buf);
    }
    return finish(result);
  }

  // Which files?
  let files = [];
  const named = new Set(); // files named on the command line: followed even when they are links
  if (!paths.length) {
    files = root ? splitZ(git(['ls-files', '-z', '-co', '--exclude-standard'], root)).map((f) => path.resolve(root, f)) : [];
    if (!root) walk(cwd, files);
  } else {
    for (const p of paths) {
      let abs = path.resolve(cwd, p);
      let stat;
      try {
        stat = fs.statSync(abs);
      } catch {
        throw new UsageError(`no such file or directory: ${p}`);
      }
      if (stat.isFile()) {
        files.push(abs);
        named.add(abs);
      } else if (stat.isDirectory()) {
        abs = realpath(abs); // git works in the real folder, which may be elsewhere for a link
        if (root && (abs === root || abs.startsWith(root + path.sep))) {
          files.push(...splitZ(git(['ls-files', '-z', '-co', '--exclude-standard', '--', '.'], abs)).map((f) => path.resolve(abs, f)));
        } else {
          walk(abs, files);
        }
      }
    }
  }

  for (const abs of [...new Set(files)]) {
    let stat;
    try {
      // Never follow a symbolic link that git or the folder walk found: git stores the link, not
      // the file it points to, and the target may be anywhere on the machine, outside the project.
      stat = named.has(abs) ? fs.statSync(abs) : fs.lstatSync(abs);
    } catch {
      continue; // deleted but still in the index
    }
    if (!stat.isFile()) continue;
    if (stat.size > MAX_FILE_BYTES) {
      if (!ignored(rel(abs))) result.skipped.push({ path: display(abs), reason: 'larger than 1 MB' });
      continue;
    }
    scanBuffer(abs, fs.readFileSync(abs));
  }

  if (root && !paths.length) result.problems.push(...envFileProblems(root, ignored, display));
  return finish(result);
}

/** Tracked or un-ignored private .env files in a repository. */
export function envFileProblems(root, ignored = () => false, display = (abs) => abs) {
  const problems = [];
  for (const file of splitZ(git(['ls-files', '-z'], root))) {
    if (isPrivateEnvFile(file) && !ignored(file)) {
      problems.push({
        level: 'error',
        code: 'env-file-tracked',
        path: display(path.resolve(root, file)),
        message: `is committed to git; stop tracking it with: git rm --cached ${JSON.stringify(file)} (then add it to .gitignore)`,
      });
    }
  }
  for (const file of splitZ(git(['ls-files', '-z', '-o', '--exclude-standard'], root))) {
    if (isPrivateEnvFile(file) && !ignored(file)) {
      problems.push({
        level: 'warning',
        code: 'env-file-not-ignored',
        path: display(path.resolve(root, file)),
        message: 'is not ignored by git, so it could be committed by accident; add it to .gitignore',
      });
    }
  }
  return problems;
}

function finish(result) {
  result.findings.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column);
  return result;
}

export class UsageError extends Error {}
