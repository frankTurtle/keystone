/* global console, process */
// Packs the package like `npm publish` would, installs the tarball into a clean directory, and
// scaffolds every template with the installed bin. Catches files missing from the published
// package (templates, dotfiles, bin) that source-tree tests cannot see.
// Fast by default (no dependency install); --full also installs, builds and tests each scaffold.
// Needs a built dist/ (run `pnpm build` first).
// Usage: node scripts/smoke-tarball.mjs [--full]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-smoke-'));
const run = (cwd, cmd, ...args) => {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  return execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
};

try {
  // `npm pack` runs prepack, which copies README and LICENSE in; --json prints the file name.
  const [{ filename, files }] = JSON.parse(
    run(pkgDir, 'npm', 'pack', '--json', '--pack-destination', work),
  );
  const packed = new Set(files.map((f) => f.path));
  const templatesDir = path.join(pkgDir, 'templates');
  const sourceFiles = fs.readdirSync(templatesDir, { recursive: true, withFileTypes: true });
  const expected = [
    'dist/cli.js',
    'README.md',
    'LICENSE',
    ...sourceFiles
      .filter((e) => e.isFile())
      .map((e) =>
        path.posix.join(
          'templates',
          path.relative(templatesDir, e.parentPath).split(path.sep).join('/'),
          e.name,
        ),
      ),
  ];
  const missing = expected.filter((f) => !packed.has(f));
  if (missing.length) throw new Error(`Tarball is missing:\n  ${missing.join('\n  ')}`);

  const install = path.join(work, 'install');
  fs.mkdirSync(install);
  run(install, 'npm', 'init', '-y');
  run(install, 'npm', 'install', path.join(work, filename));
  const bin = path.join(install, 'node_modules', '.bin', 'create-keystone');

  const full = process.argv.includes('--full');
  const templates = fs
    .readdirSync(templatesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('_'))
    .map((e) => e.name);
  for (const template of templates) {
    const dir = path.join(work, `app-${template}`);
    run(work, bin, dir, '-y', '--no-git', ...(full ? [] : ['--no-install']), '-t', template);
    if (!fs.existsSync(path.join(dir, 'package.json')))
      throw new Error(`${template}: no package.json`);
    if (full) {
      run(dir, 'npm', 'run', 'build');
      run(dir, 'npm', 'test');
    }
    console.log(`ok: ${template}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
