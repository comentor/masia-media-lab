// Builds one publishable package: empties dist/, compiles src/ with the package's own TypeScript (tsconfig.build.json),
// then fixes the declaration files. Run from the package folder: `node ../scripts/build-lib.mjs`.
//
// The sources import each other as './name.ts' so that Node, tsx and Vite can run them untouched. `tsc` rewrites those
// specifiers to './name.js' in the emitted JavaScript but leaves them as they are in the .d.ts files, where a consumer's
// TypeScript could not resolve them. The pass below rewrites them there too.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';

const cwd = process.cwd();
const dist = join(cwd, 'dist');
// The compiler is found through its own package.json ("bin"), not by the path typescript/bin/tsc: TypeScript 7 does not export that path.
const typescriptJson = createRequire(join(cwd, 'package.json')).resolve('typescript/package.json');
const tsc = join(dirname(typescriptJson), JSON.parse(readFileSync(typescriptJson, 'utf8')).bin.tsc);

rmSync(dist, { recursive: true, force: true });
const run = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { cwd, stdio: 'inherit' });
if (run.status !== 0) process.exit(run.status ?? 1);

const RELATIVE_TS = /(from\s+|import\s*\(\s*)(['"])(\.{1,2}\/[^'"\n]+)\.ts\2/g;
let rewritten = 0;
for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.d.ts')) continue;
  const file = join(entry.parentPath, entry.name);
  const before = readFileSync(file, 'utf8');
  const after = before.replace(RELATIVE_TS, (_all, lead, quote, path) => `${lead}${quote}${path}.js${quote}`);
  if (after !== before) {
    writeFileSync(file, after);
    rewritten++;
  }
}
const left = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && /\.(d\.ts|js)$/.test(e.name))
  .filter((e) => /['"]\.{1,2}\/[^'"\n]+\.ts['"]/.test(readFileSync(join(e.parentPath, e.name), 'utf8')));
if (left.length > 0) {
  console.error(`dist still imports .ts files: ${left.map((e) => e.name).join(', ')}`);
  process.exit(1);
}
console.log(`built ${basename(cwd)}: ${rewritten} declaration files fixed`);
