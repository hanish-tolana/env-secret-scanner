// Command-line entry point. `main` returns an exit code: 0 ok, 1 problems found, 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { checkEnv } from './check.js';
import { colorsEnabled, formatCheck, formatScan, palette } from './format.js';
import { HookConflictError, installHook, uninstallHook } from './hook.js';
import { makeExample } from './init.js';
import { listRules } from './rules.js';
import { scanProject, UsageError } from './scan.js';
import { VERSION } from './version.js';

const COMMANDS = {
  check: {
    usage: 'envkeeper check [--env <file>] [--example <file>] [--strict]',
    summary: 'Compare .env with .env.example',
    details: [
      'Reports keys missing from .env, keys not documented in the example, empty values',
      'for keys marked "# required" in the example, duplicate keys, syntax problems,',
      'and real-looking secrets inside the example file.',
      '',
      '  --env <file>       the env file to check (default: .env)',
      '  --example <file>   the template it should match (default: .env.example)',
      '  --strict           also exit with 1 when there are only warnings',
    ],
    values: ['env', 'example'],
    flags: ['strict'],
  },
  scan: {
    usage: 'envkeeper scan [paths...] [--staged] [--strict]',
    summary: 'Find secrets in files or in staged changes',
    details: [
      'Without paths, scans the files git knows about (tracked or not ignored), or every',
      'file below the current folder outside a git repository. Also reports .env files',
      'that are committed or not ignored.',
      '',
      '  --staged   scan exactly what will be committed (use in a pre-commit hook)',
      '  --strict   also exit with 1 when there are only warnings',
      '',
      'Silence a false positive with an "envkeeper:allow" comment on that line, or list',
      'paths in .envkeeperignore (gitignore syntax).',
      'Symbolic links are not followed, unless you name them.',
    ],
    values: [],
    flags: ['staged', 'strict'],
    positionals: true,
  },
  init: {
    usage: 'envkeeper init [--from <file>] [--out <file>] [--keep-defaults] [--force]',
    summary: 'Create .env.example from .env without the secrets',
    details: [
      'Copies keys, order and comments; removes values.',
      '',
      '  --from <file>      source file (default: .env)',
      '  --out <file>       file to write (default: .env.example)',
      '  --keep-defaults    keep values that are clearly not secrets, like PORT=3000',
      '  --force            overwrite the output file if it exists',
    ],
    values: ['from', 'out'],
    flags: ['keep-defaults', 'force'],
  },
  hook: {
    usage: 'envkeeper hook install [--force] | envkeeper hook uninstall',
    summary: 'Add or remove a git pre-commit hook that runs "scan --staged"',
    details: [
      'The hook blocks a commit when it adds secrets or private .env files.',
      'It respects core.hooksPath. An existing hook is never replaced without --force',
      '(the old one is then kept next to it and restored by uninstall).',
    ],
    values: [],
    flags: ['force'],
    positionals: true,
  },
  rules: {
    usage: 'envkeeper rules',
    summary: 'List the secret detection rules',
    details: [],
    values: [],
    flags: [],
  },
  help: {
    usage: 'envkeeper help [command]',
    summary: 'Show help',
    details: [],
    values: [],
    flags: [],
    positionals: true,
  },
};

const GLOBAL_FLAGS = ['json', 'no-color', 'color', 'help', 'version'];
const ALL_VALUE_FLAGS = new Set(Object.values(COMMANDS).flatMap((c) => c.values));

function generalHelp() {
  const lines = [
    `envkeeper ${VERSION} - keep .env files healthy and secrets out of git`,
    '',
    'Usage:',
    ...Object.entries(COMMANDS)
      .filter(([name]) => name !== 'help')
      .map(([, c]) => '  ' + c.usage),
    '',
    'Commands:',
    ...Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(8)}${c.summary}`),
    '',
    'Options for every command:',
    '  --json          machine-readable output',
    '  --no-color      plain output (or set NO_COLOR=1)',
    '  -h, --help      help for a command, e.g. envkeeper check --help',
    '  -v, --version   print the version',
    '',
    'Exit codes: 0 = all good, 1 = problems found, 2 = usage error',
  ];
  return lines.join('\n') + '\n';
}

function commandHelp(name) {
  const c = COMMANDS[name];
  return [`Usage: ${c.usage}`, '', c.summary + '.', ...(c.details.length ? ['', ...c.details] : [])].join('\n') + '\n';
}

function distance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

function suggest(word, options) {
  const best = options.map((o) => [o, distance(word, o)]).sort((x, y) => x[1] - y[1])[0];
  return best && best[1] <= 2 ? best[0] : null;
}

/** Split argv into command, options and positionals. Throws UsageError. */
export function parseArgs(argv) {
  const opts = {};
  const positionals = [];
  let command = null;
  const pending = [...argv];

  while (pending.length) {
    const arg = pending.shift();
    if (arg === '--') {
      positionals.push(...pending.splice(0));
      break;
    }
    if (arg === '-h') {
      opts.help = true;
      continue;
    }
    if (arg === '-v' || arg === '-V') {
      opts.version = true;
      continue;
    }
    if (arg.startsWith('--')) {
      let [name, value] = arg.slice(2).split(/=(.*)/s, 2);
      if (ALL_VALUE_FLAGS.has(name)) {
        if (value === undefined) {
          if (!pending.length || pending[0].startsWith('-')) throw new UsageError(`--${name} needs a value`);
          value = pending.shift();
        }
        // An empty value (--env "$UNSET_VAR") must not quietly fall back to the default file.
        if (value === '') throw new UsageError(`--${name} needs a value`);
        opts[name] = value;
      } else {
        if (value !== undefined) throw new UsageError(`--${name} does not take a value`);
        opts[name] = true;
      }
      continue;
    }
    if (arg.startsWith('-') && arg !== '-') {
      throw new UsageError(`unknown option ${arg}`);
    }
    if (command === null) command = arg;
    else positionals.push(arg);
  }
  return { command, opts, positionals };
}

function validateOptions(command, opts) {
  const spec = COMMANDS[command];
  const allowed = new Set([...GLOBAL_FLAGS, ...spec.values, ...spec.flags]);
  for (const name of Object.keys(opts)) {
    if (!allowed.has(name)) {
      const hint = suggest(name, [...allowed]);
      throw new UsageError(
        `unknown option --${name} for "${command}"` + (hint ? ` (did you mean --${hint}?)` : '')
      );
    }
  }
}

function readOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * @param {string[]} argv
 * @param {{cwd?: string, stdout?: {write: Function, isTTY?: boolean}, stderr?: {write: Function}, env?: object}} [io]
 * @returns {Promise<number>} exit code
 */
export async function main(argv, io = {}) {
  const cwd = io.cwd || process.cwd();
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const env = io.env || process.env;
  const write = (s) => stdout.write(s);

  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    return usageError(err, stderr);
  }
  const { opts, positionals } = parsed;
  let { command } = parsed;

  const useColor = opts['no-color'] ? false : opts.color ? true : colorsEnabled({ env, stream: stdout });
  const c = palette(useColor);
  const json = (obj) => write(JSON.stringify(obj, null, 2) + '\n');

  if (opts.version) {
    write(VERSION + '\n');
    return 0;
  }
  if (!command) {
    write(generalHelp());
    return opts.help ? 0 : 2;
  }
  if (command === 'help') {
    const topic = positionals[0];
    if (topic && !COMMANDS[topic]) return usageError(new UsageError(`unknown command "${topic}"`), stderr);
    write(topic ? commandHelp(topic) : generalHelp());
    return 0;
  }
  if (!COMMANDS[command]) {
    const hint = suggest(command, Object.keys(COMMANDS));
    return usageError(new UsageError(`unknown command "${command}"` + (hint ? ` (did you mean "${hint}"?)` : '')), stderr);
  }
  if (opts.help) {
    write(commandHelp(command));
    return 0;
  }

  try {
    validateOptions(command, opts);
    if (!COMMANDS[command].positionals && positionals.length) {
      throw new UsageError(`"${command}" does not take arguments (got "${positionals[0]}")`);
    }

    if (command === 'check') {
      const envPath = opts.env || '.env';
      const examplePath = opts.example || '.env.example';
      const result = checkEnv({
        envText: readOrNull(path.resolve(cwd, envPath)),
        exampleText: readOrNull(path.resolve(cwd, examplePath)),
        envPath,
        examplePath,
      });
      const failed = result.errors.length > 0 || (opts.strict && result.warnings.length > 0);
      if (opts.json) json({ command, ok: !failed, env: envPath, example: examplePath, ...result });
      else write(formatCheck(result, { envPath, examplePath, c }));
      return failed ? 1 : 0;
    }

    if (command === 'scan') {
      const result = scanProject({ cwd, paths: positionals, staged: Boolean(opts.staged) });
      const errors = result.problems.filter((p) => p.level === 'error');
      const warnings = result.problems.filter((p) => p.level === 'warning');
      const failed = result.findings.length > 0 || errors.length > 0 || (opts.strict && warnings.length > 0);
      if (opts.json) {
        json({
          command,
          ok: !failed,
          staged: Boolean(opts.staged),
          filesScanned: result.filesScanned,
          findings: result.findings,
          problems: result.problems,
          skipped: result.skipped,
        });
      } else {
        write(formatScan(result, { c }));
        if (failed && opts.staged) {
          write(c.gray('Commit blocked by envkeeper. To commit anyway (not recommended): git commit --no-verify') + '\n');
        }
      }
      return failed ? 1 : 0;
    }

    if (command === 'init') {
      const from = opts.from || '.env';
      const out = opts.out || '.env.example';
      const fromAbs = path.resolve(cwd, from);
      const outAbs = path.resolve(cwd, out);
      const source = readOrNull(fromAbs);
      if (source == null) {
        return fail(`${from} not found. Use --from to pick the env file to copy keys from.`, { command, opts, json, stderr, c });
      }
      if (fromAbs === outAbs) {
        throw new UsageError('--from and --out must be different files');
      }
      if (fs.existsSync(outAbs) && !opts.force) {
        return fail(`${out} already exists. Use --force to overwrite it.`, { command, opts, json, stderr, c });
      }
      const result = makeExample(source, { keepDefaults: Boolean(opts['keep-defaults']) });
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, result.text);
      if (opts.json) {
        json({ command, ok: true, from, out, keys: result.keys, keptDefaults: result.kept });
      } else {
        const kept = result.kept.length ? `, kept ${result.kept.length} default${result.kept.length === 1 ? '' : 's'}` : '';
        write(`${c.green('✔')} Wrote ${out}` + c.gray(` (${result.keys} keys${kept})`) + '\n');
        write(c.gray(`Tip: put "# required" above keys that must have a value; envkeeper check will enforce it.`) + '\n');
      }
      return 0;
    }

    if (command === 'hook') {
      const action = positionals[0];
      if (positionals.length > 1) throw new UsageError(`unexpected argument "${positionals[1]}"`);
      if (action === 'install') {
        let result;
        try {
          result = installHook({ cwd, force: Boolean(opts.force) });
        } catch (err) {
          if (err instanceof HookConflictError) {
            return fail(err.message, { command, opts, json, stderr, c, extra: { path: err.path, add: err.command } });
          }
          throw err;
        }
        const shown = path.relative(cwd, result.path) || result.path;
        if (opts.json) json({ command, action, ok: true, path: result.path, runs: `${result.command} scan --staged`, backup: result.backup });
        else {
          write(`${c.green('✔')} ${result.replaced ? 'Updated' : 'Installed'} pre-commit hook: ${shown}\n`);
          if (result.backup) write(c.gray(`  Your previous hook was saved as ${path.relative(cwd, result.backup) || result.backup}`) + '\n');
          write(c.gray(`  Every commit now runs: ${result.command} scan --staged`) + '\n');
        }
        return 0;
      }
      if (action === 'uninstall') {
        const result = uninstallHook({ cwd });
        const shown = path.relative(cwd, result.path) || result.path;
        if (opts.json) json({ command, action, ok: true, path: result.path, removed: result.removed, restored: result.restored });
        else if (result.removed) {
          write(`${c.green('✔')} Removed envkeeper's pre-commit hook (${shown})\n`);
          if (result.restored) write(c.gray('  Your previous pre-commit hook was restored.') + '\n');
        } else {
          write(`No envkeeper hook found at ${shown}; nothing to do.\n`);
        }
        return 0;
      }
      throw new UsageError(action ? `unknown hook action "${action}" (use install or uninstall)` : 'say "hook install" or "hook uninstall"');
    }

    if (command === 'rules') {
      const rules = listRules();
      if (opts.json) json({ command, rules });
      else {
        const width = Math.max(...rules.map((r) => r.id.length));
        write(rules.map((r) => `${r.id.padEnd(width)}  ${r.name}`).join('\n') + '\n');
      }
      return 0;
    }
  } catch (err) {
    if (err instanceof UsageError) return usageError(err, stderr);
    stderr.write(`envkeeper: ${err && err.message ? err.message : err}\n`);
    return 2;
  }
  return 2;
}

function usageError(err, stderr) {
  stderr.write(`envkeeper: ${err.message}\nRun "envkeeper --help" for usage.\n`);
  return 2;
}

function fail(message, { command, opts, json, stderr, c, extra = {} }) {
  if (opts.json) json({ command, ok: false, error: message, ...extra });
  else stderr.write(`${c.red('✖')} ${message}\n`);
  return 1;
}
