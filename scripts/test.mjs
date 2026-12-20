// Runs every test/*.test.js file with the built-in node:test runner:  npm test
// `node --test "test/*.test.js"` only expands the glob itself on Node.js 21 and newer, and the
// Windows shell never expands it, so the files are listed here. Works on every Node.js >= 18.
// Extra arguments are passed on, e.g.  npm test -- --test-name-pattern=hook

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = fs
  .readdirSync(path.join(ROOT, 'test'))
  .filter((f) => f.endsWith('.test.js'))
  .sort()
  .map((f) => path.join('test', f));

const res = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], { cwd: ROOT, stdio: 'inherit' });
if (res.error) console.error(`envkeeper tests: ${res.error.message}`);
process.exitCode = res.status ?? 1;
