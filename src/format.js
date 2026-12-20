// Human-readable output.

export function colorsEnabled({ env = process.env, stream = process.stdout, flag } = {}) {
  if (flag === false) return false;
  if ('NO_COLOR' in env && env.NO_COLOR !== '') return false;
  if ('FORCE_COLOR' in env) return env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false';
  return Boolean(stream && stream.isTTY) && env.TERM !== 'dumb';
}

export function palette(enabled) {
  const wrap = (open, close) => (s) => (enabled ? `\x1b[${open}m${s}\x1b[${close}m` : String(s));
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    green: wrap(32, 39),
    yellow: wrap(33, 39),
    cyan: wrap(36, 39),
    gray: wrap(90, 39),
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - s.length));

export function formatCheck(result, { envPath, examplePath, c }) {
  const out = [];
  out.push(c.bold(`envkeeper check`) + c.gray(`  ${envPath} vs ${examplePath}`));
  out.push('');
  const all = [...result.errors, ...result.warnings];
  if (!all.length) {
    out.push(`  ${c.green('✔')} ${envPath} matches ${examplePath}` + c.gray(` (${plural(result.keys, 'key')})`));
    return out.join('\n') + '\n';
  }
  const where = (i) => (i.line ? `${i.file}:${i.line}` : i.file);
  const width = Math.min(32, Math.max(...all.map((i) => where(i).length)));
  for (const i of all) {
    const icon = i.level === 'error' ? c.red('✖') : c.yellow('!');
    out.push(`  ${icon} ${c.gray(pad(where(i), width))}  ${i.message}`);
  }
  out.push('');
  const summary = [
    result.errors.length ? c.red(plural(result.errors.length, 'error')) : null,
    result.warnings.length ? c.yellow(plural(result.warnings.length, 'warning')) : null,
  ].filter(Boolean);
  out.push(summary.join(', '));
  return out.join('\n') + '\n';
}

export function formatScan(result, { c }) {
  const out = [];
  const files = new Map();
  for (const f of result.findings) {
    if (!files.has(f.path)) files.set(f.path, []);
    files.get(f.path).push(f);
  }
  const errors = result.problems.filter((p) => p.level === 'error');
  const warnings = result.problems.filter((p) => p.level === 'warning');

  if (!result.findings.length && !result.problems.length) {
    out.push(`${c.green('✔')} No secrets found` + c.gray(` (${plural(result.filesScanned, 'file')} scanned)`));
  }

  if (result.findings.length) {
    out.push(
      c.red(c.bold(`✖ ${plural(result.findings.length, 'possible secret')} in ${plural(files.size, 'file')}`))
    );
    for (const [file, list] of files) {
      out.push('');
      out.push('  ' + c.bold(file));
      const locWidth = Math.max(...list.map((f) => `${f.line}:${f.column}`.length));
      const nameWidth = Math.max(...list.map((f) => f.description.length));
      const previewWidth = Math.max(...list.map((f) => f.preview.length));
      for (const f of list) {
        out.push(
          `    ${c.gray(pad(`${f.line}:${f.column}`, locWidth))}  ${pad(f.description, nameWidth)}  ` +
            `${c.cyan(pad(f.preview, previewWidth))}  ${c.gray(f.rule)}`
        );
      }
    }
  }

  if (result.problems.length) {
    if (out.length) out.push('');
    for (const p of [...errors, ...warnings]) {
      const icon = p.level === 'error' ? c.red('✖') : c.yellow('!');
      out.push(`${icon} ${c.bold(p.path)} ${p.message}`);
    }
  }

  if (result.findings.length) {
    out.push('');
    out.push(c.gray('Remove the secret, or if it is a false positive add "envkeeper:allow" in a comment'));
    out.push(c.gray('on that line, or list the file in .envkeeperignore.'));
  }
  if (result.skipped.length) {
    out.push(c.gray(`Skipped ${plural(result.skipped.length, 'file')} (binary or larger than 1 MB).`));
  }
  return out.join('\n') + '\n';
}
