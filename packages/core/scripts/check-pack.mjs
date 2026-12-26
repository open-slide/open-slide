// Vite serves the shipped src/ files to the browser as-is, so every relative
// or `@/` import they make must resolve to a file that is also in the tarball.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const pkgRoot = path.resolve(import.meta.dirname, '..');
const [{ files }] = JSON.parse(
  execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: pkgRoot,
    encoding: 'utf8',
  }),
);
const shipped = new Set(files.map((f) => f.path));

const SOURCE_RE = /\.(ts|tsx|js|jsx|mjs)$/;
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g;
const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx'];

const missing = [];
for (const file of shipped) {
  if (!file.startsWith('src/') || !SOURCE_RE.test(file)) continue;
  const code = readFileSync(path.join(pkgRoot, file), 'utf8');
  for (const [, spec] of code.matchAll(IMPORT_RE)) {
    let base;
    if (spec.startsWith('@/')) base = path.posix.join('src/app', spec.slice(2));
    else if (spec.startsWith('.')) base = path.posix.join(path.posix.dirname(file), spec);
    else continue;
    base = base.replace(/\?.*$/, '');
    if (!EXTENSIONS.some((ext) => shipped.has(base + ext))) {
      missing.push(`${file}: '${spec}'`);
    }
  }
}

if (missing.length > 0) {
  console.error('Shipped files import paths missing from the package:');
  for (const line of missing) console.error(`  ${line}`);
  process.exit(1);
}

// Vite aliases point at shipped source files by path, not by import, so the
// import scan above never sees them. A missing target breaks every published
// install at build time. `dist/` targets are build output, not tarball input.
const CONFIG_SOURCE = readFileSync(path.join(pkgRoot, 'src/vite/config.ts'), 'utf8');
const ALIAS_TARGET_RE = /path\.join\(PKG_ROOT,\s*((?:'[^']+',?\s*)+)\)/g;
const ships = (target) =>
  shipped.has(target) || [...shipped].some((file) => file.startsWith(`${target}/`));
const unshipped = [];
for (const [, argList] of CONFIG_SOURCE.matchAll(ALIAS_TARGET_RE)) {
  const segments = [...argList.matchAll(/'([^']+)'/g)].map(([, segment]) => segment);
  if (segments[0] !== 'src') continue;
  const target = path.posix.join(...segments);
  if (!ships(target)) unshipped.push(target);
}
if (unshipped.length > 0) {
  console.error('Vite aliases point at package paths missing from the tarball:');
  for (const line of unshipped) console.error(`  ${line}`);
  process.exit(1);
}

console.log(`check-pack: ${shipped.size} files, all source imports and alias targets resolve.`);
