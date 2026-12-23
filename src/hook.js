// Install or remove a git pre-commit hook that runs `hushpoint scan --staged`.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, gitRoot, UsageError } from './scan.js';

export const HOOK_MARKER = '# hushpoint-managed-hook';
const BACKUP_SUFFIX = '.hushpoint-backup';

/** Directory git runs hooks from, honouring core.hooksPath. */
export function hooksDir(cwd) {
  const root = gitRoot(cwd);
  if (!root) throw new UsageError('not inside a git repository');
  let custom = '';
  try {
    custom = git(['config', '--get', 'core.hooksPath'], root).trim();
  } catch {
    /* not set */
  }
  if (custom) {
    if (custom.startsWith('~')) custom = path.join(process.env.HOME || process.env.USERPROFILE || '', custom.slice(1));
    return path.resolve(root, custom);
  }
  const gitPath = git(['rev-parse', '--git-path', 'hooks'], root).trim();
  return path.resolve(root, gitPath);
}

const shellPath = (p) => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);
const quote = (s) => `"${String(s).replace(/(["\\$`])/g, '\\$1')}"`;

/**
 * The command the hook should run, pointing at this exact hushpoint.
 * @param {{execPath?: string, cliPath?: string}} [runtime] overrides for tests
 */
export function selfCommand(runtime = {}) {
  const execPath = runtime.execPath ?? process.execPath;
  const cliPath = runtime.cliPath ?? defaultCliPath();
  const runner = path.basename(execPath).toLowerCase().replace(/\.exe$/, '');
  const isScriptRunner = ['node', 'nodejs', 'bun', 'deno'].includes(runner);
  if (!isScriptRunner || !cliPath) {
    return quote(shellPath(execPath)); // a compiled single-file binary
  }
  if (/[\\/]_npx[\\/]/.test(cliPath)) {
    return 'npx --yes github:hanish-tolana/env-secret-scanner'; // npx cache paths are temporary
  }
  return `${quote(shellPath(execPath))} ${quote(shellPath(cliPath))}`;
}

function defaultCliPath() {
  try {
    const here = fileURLToPath(import.meta.url);
    if (here.includes('$bunfs') || here.includes('~BUN')) return null; // inside a compiled binary
    return path.resolve(path.dirname(here), '..', 'bin', 'hushpoint.js');
  } catch {
    return null;
  }
}

export function hookScript(command) {
  return [
    '#!/bin/sh',
    HOOK_MARKER,
    '# Blocks commits that contain secrets or private .env files.',
    '# Remove with: hushpoint hook uninstall   (skip once with: git commit --no-verify)',
    `${command} scan --staged`,
    '',
  ].join('\n');
}

/**
 * @param {{cwd: string, force?: boolean, runtime?: object}} options
 * @returns {{path: string, replaced: boolean, backup: string|null, command: string}}
 */
export function installHook({ cwd, force = false, runtime }) {
  const dir = hooksDir(cwd);
  const file = path.join(dir, 'pre-commit');
  const command = selfCommand(runtime);
  let backup = null;
  let replaced = false;

  // lstat, not exists: a hook can be a symbolic link (also a broken one) to a script elsewhere.
  const existing = fs.lstatSync(file, { throwIfNoEntry: false });
  if (existing) {
    const current = existing.isFile() ? fs.readFileSync(file, 'utf8') : '';
    if (current.includes(HOOK_MARKER)) {
      replaced = true; // ours: refresh it
    } else if (!force) {
      const err = new HookConflictError(
        `a pre-commit hook already exists at ${file}.\n` +
          `To run hushpoint from it, add this line to that hook:\n\n    ${command} scan --staged\n\n` +
          'Or replace it with: hushpoint hook install --force (the old hook is kept as pre-commit' + BACKUP_SUFFIX + ')'
      );
      err.path = file;
      err.command = `${command} scan --staged`;
      throw err;
    } else {
      // Move the old hook aside as it is. Copying it and then writing over `file` would write
      // through a symbolic link and overwrite the script it points to.
      backup = file + BACKUP_SUFFIX;
      fs.renameSync(file, backup);
      replaced = true;
    }
  }

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, hookScript(command), { mode: 0o755 });
  try {
    fs.chmodSync(file, 0o755);
  } catch {
    /* Windows */
  }
  return { path: file, replaced, backup, command };
}

/** @returns {{path: string, removed: boolean, restored: boolean}} */
export function uninstallHook({ cwd }) {
  const dir = hooksDir(cwd);
  const file = path.join(dir, 'pre-commit');
  if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').includes(HOOK_MARKER)) {
    return { path: file, removed: false, restored: false };
  }
  fs.rmSync(file);
  const backup = file + BACKUP_SUFFIX;
  let restored = false;
  if (fs.existsSync(backup)) {
    fs.renameSync(backup, file);
    restored = true;
  }
  return { path: file, removed: true, restored };
}

export class HookConflictError extends Error {}
