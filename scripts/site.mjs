// Prepares the website: copies the browser-safe modules from src/ into site/lib/src/, so the
// playground on the website runs exactly the same code as the command-line tool.
// Fails if any of those modules (or anything they import) needs a Node.js built-in.
//   npm run site            then serve the site/ folder, e.g. npx serve site

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The modules the website imports directly. Their imports are followed automatically. */
export const ENTRY_MODULES = ['check.js', 'init.js', 'textscan.js', 'format.js', 'rules.js', 'version.js'];

const IMPORT_RE = /^\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm;

/** Walk the import graph from the entry modules. Returns the files and any non-relative imports. */
export function browserModules(srcDir = path.join(ROOT, 'src'), entries = ENTRY_MODULES) {
  const files = new Set();
  const external = [];
  const visit = (name) => {
    if (files.has(name)) return;
    files.add(name);
    const text = fs.readFileSync(path.join(srcDir, name), 'utf8');
    for (const m of text.matchAll(IMPORT_RE)) {
      const spec = m[1] ?? m[2];
      if (spec.startsWith('./')) visit(path.posix.normalize(spec.slice(2)));
      else external.push({ file: name, spec });
    }
  };
  entries.forEach(visit);
  return { files: [...files].sort(), external };
}

/** Copy the browser modules to outDir (replacing what was there). Returns the copied file names. */
export function buildSite({ srcDir = path.join(ROOT, 'src'), outDir = path.join(ROOT, 'site', 'lib', 'src') } = {}) {
  const { files, external } = browserModules(srcDir);
  if (external.length) {
    const list = external.map((e) => `${e.file} imports "${e.spec}"`).join('\n  ');
    throw new Error(`these modules can't run in a browser:\n  ${list}`);
  }
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(srcDir, f), path.join(outDir, f));
  return files;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const files = buildSite();
    console.log(`Copied ${files.length} modules to site/lib/src: ${files.join(', ')}`);
  } catch (err) {
    console.error(`hushpoint site: ${err.message}`);
    process.exitCode = 1;
  }
}
