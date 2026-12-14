// Proves that what npm users would get actually works. For every public workspace package (one that is not
// "private": true) it packs the package the way a release does, checks the packed manifest and file list, installs the
// tarballs into a throwaway project and, from there, imports every entry point in Node and type-checks a small consumer
// file with strict settings and `skipLibCheck: false`. Run `pnpm build` first; `pnpm check:packages` is the shortcut.
//
// It needs the npm registry once, to install `zod`, `typescript` and `@types/node` next to the tarballs.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const failures = [];
const fail = (pkg, message) => failures.push(`${pkg}: ${message}`);

/** Run a program, keep its output, never throw. `pnpm` and `npm` are .cmd files on Windows and need a shell there (node does not). */
function run(command, args, cwd) {
  const out = spawnSync(command, args, { cwd, encoding: 'utf8', shell: WIN && (command === 'pnpm' || command === 'npm'), env: { ...process.env, npm_config_update_notifier: 'false' } });
  return { ok: out.status === 0, text: `${out.stdout ?? ''}${out.stderr ?? ''}`.trim() };
}

/** The workspace's package folders, from pnpm-workspace.yaml (plain entries and `dir/*`). */
function workspaceDirs() {
  const yaml = readFileSync(join(ROOT, 'pnpm-workspace.yaml'), 'utf8');
  const dirs = [];
  for (const m of yaml.split('\n').map((l) => /^\s*-\s*["']?([^"'\s]+)["']?\s*$/.exec(l)).filter(Boolean)) {
    const entry = m[1];
    if (entry.endsWith('/*')) {
      const base = join(ROOT, entry.slice(0, -2));
      for (const d of readdirSync(base, { withFileTypes: true })) if (d.isDirectory()) dirs.push(join(base, d.name));
    } else dirs.push(join(ROOT, entry));
  }
  return dirs.filter((d) => existsSync(join(d, 'package.json')));
}

/**
 * The tools `REGISTRY` holds, by name: read from the table in tools/README.md, which `tools/test/readme.test.ts` keeps equal to
 * the registry in the source. The installed package must hold exactly these (not a count written down here).
 */
function registryToolNames() {
  const readme = readFileSync(join(ROOT, 'tools', 'README.md'), 'utf8');
  const block = readme.slice(readme.indexOf('<!-- tools-table -->'), readme.indexOf('<!-- /tools-table -->'));
  const names = [...block.matchAll(/^\| `(studio_[a-z_]+)` \|/gm)].map((m) => m[1]);
  if (names.length === 0) throw new Error('tools/README.md has no table of tools between its markers');
  return names;
}

/** A minimal reader for the tarball `npm pack` makes: every file as name -> bytes. Handles ustar prefixes and pax paths. */
function readTarball(file) {
  const tar = gunzipSync(readFileSync(file));
  const files = new Map();
  let pending = null;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const text = (from, to) => header.subarray(from, to).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(text(124, 136).trim() || '0', 8);
    const type = text(156, 157);
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const path = /(?:^|\n)\d+ path=([^\n]+)/.exec(body.toString('utf8'));
      pending = path ? path[1] : null;
    } else if (type === '0' || type === '') {
      const prefix = text(345, 500);
      const name = pending ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100));
      pending = null;
      files.set(name.replace(/^package\//, ''), Buffer.from(body));
    }
  }
  return files;
}

/** Every file path an `exports` map (or `main`, `types`) points at. */
function targetsOf(value, into = new Set()) {
  if (typeof value === 'string') into.add(value);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) targetsOf(v, into);
  return into;
}

const publicPackages = workspaceDirs()
  .map((dir) => ({ dir, manifest: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) }))
  .filter((p) => p.manifest.private !== true);
if (publicPackages.length === 0) {
  console.error('No public packages found.');
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'mml-check-'));
const packed = [];
try {
  const tarballs = join(work, 'tarballs');
  mkdirSync(tarballs);

  // 1. pack each package and look at what would be published
  for (const { dir, manifest } of publicPackages) {
    const name = manifest.name;
    if (!existsSync(join(dir, 'dist'))) {
      fail(name, 'dist/ is missing: run `pnpm build` first');
      continue;
    }
    const pack = run('pnpm', ['pack', '--pack-destination', tarballs], dir);
    if (!pack.ok) {
      fail(name, `pnpm pack failed:\n${pack.text}`);
      continue;
    }
    const tgz = join(tarballs, `${name.replace(/^@/, '').replace('/', '-')}-${manifest.version}.tgz`);
    if (!existsSync(tgz)) {
      fail(name, `pnpm pack did not make ${tgz}`);
      continue;
    }
    const files = readTarball(tgz);
    const m = JSON.parse(files.get('package.json')?.toString('utf8') ?? '{}');
    packed.push({ name, tgz, manifest: m });

    if (m.private) fail(name, 'the packed manifest is private');
    for (const field of ['license', 'sideEffects', 'repository', 'exports', 'files']) if (m[field] === undefined) fail(name, `package.json has no "${field}"`);
    if (!files.has('README.md')) fail(name, 'README.md is not in the tarball');
    if (!files.has('LICENSE')) fail(name, 'LICENSE is not in the tarball');
    for (const path of files.keys()) {
      if (!/^(package\.json|README\.md|LICENSE|CHANGELOG\.md|dist\/.+)$/.test(path)) fail(name, `unexpected file in the tarball: ${path}`);
    }
    for (const target of [...targetsOf(m.exports), ...targetsOf(m.main), ...targetsOf(m.types)]) {
      const path = target.replace(/^\.\//, '');
      if (!files.has(path)) fail(name, `"${target}" is in package.json but not in the tarball`);
      if (!path.startsWith('dist/')) fail(name, `"${target}" does not point into dist/ (publishConfig.exports is missing?)`);
    }
    for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [dep, range] of Object.entries(m[section] ?? {})) if (String(range).startsWith('workspace:')) fail(name, `${section}.${dep} is still "${range}"`);
    }
    console.log(`packed ${name}@${manifest.version}: ${files.size} files`);
  }
  if (failures.length > 0) throw new Error('packing failed');

  // 2. install the tarballs into a project that knows nothing about this repository
  const consumer = join(work, 'consumer');
  mkdirSync(consumer);
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
  const install = run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', ...packed.map((p) => p.tgz), 'zod@^4', 'typescript@~5.9', '@types/node@^22'], consumer);
  if (!install.ok) throw new Error(`npm install of the tarballs failed:\n${install.text}`);

  // 3. import every entry point in Node, and use what the package is for
  const entries = packed.flatMap((p) => Object.keys(p.manifest.exports ?? {}).filter((k) => k.startsWith('.')).map((k) => `${p.name}${k.slice(1)}`));
  const smoke = [
    ...entries.map((e, i) => `const m${i} = await import(${JSON.stringify(e)});\nif (Object.keys(m${i}).length === 0) throw new Error(${JSON.stringify(`${e} exports nothing`)});`),
    ...(packed.some((p) => p.name === '@masia-media-lab/studio-tools')
      ? [
          `import { emptyFilm } from '@masia-media-lab/spec';`,
          `import { REGISTRY, MemoryStore, callTool } from '@masia-media-lab/studio-tools';`,
          `const expected = ${JSON.stringify(registryToolNames())};`,
          `const names = REGISTRY.tools.map((t) => t.name);`,
          `if (JSON.stringify(names) !== JSON.stringify(expected)) throw new Error('expected the ' + expected.length + ' tools of the registry, got ' + names.length + ': ' + names.join(', '));`,
          `const store = new MemoryStore(emptyFilm({ title: 'check' }));`,
          `const { result } = await callTool(REGISTRY, 'studio_scenes_get', {}, { store, actor: 'check' });`,
          `if (result.success !== true) throw new Error('studio_scenes_get failed: ' + result.message);`,
        ]
      : []),
  ];
  // static imports must come first in a module
  const body = [...smoke.filter((l) => l.startsWith('import ')), ...smoke.filter((l) => !l.startsWith('import '))].join('\n');
  writeFileSync(join(consumer, 'smoke.mjs'), `${body}\nconsole.log('imports ok: ' + ${JSON.stringify(entries.length)} + ' entry points');\n`);
  const node = run(process.execPath, ['smoke.mjs'], consumer);
  if (!node.ok) throw new Error(`importing the installed packages failed:\n${node.text}`);
  console.log(node.text);

  // 4. type-check a consumer file against the shipped .d.ts files, with nothing skipped
  const lines = [];
  if (packed.some((p) => p.name === '@masia-media-lab/spec')) {
    lines.push(`import { emptyFilm, validate, type FilmSpec } from '@masia-media-lab/spec';`);
    lines.push(`export const film: FilmSpec = emptyFilm({ title: 'check' });`, `export const problems = validate(film);`);
  }
  if (packed.some((p) => p.name === '@masia-media-lab/studio-tools')) {
    lines.push(
      `import { REGISTRY, MemoryStore, callTool, type FilmStore, type ToolResult } from '@masia-media-lab/studio-tools';`,
      `import { JsonFileStore } from '@masia-media-lab/studio-tools/json-file-store';`,
      `import { formatChange, type Change } from '@masia-media-lab/studio-tools/diff';`,
      `const store: FilmStore = new MemoryStore();`,
      `export const file: FilmStore = new JsonFileStore('film.json');`,
      `export const ask = async (): Promise<ToolResult> => (await callTool(REGISTRY, 'studio_scenes_get', {}, { store, actor: 'check' })).result;`,
      `export const line = (c: Change): string => formatChange(c);`,
    );
  }
  writeFileSync(join(consumer, 'consumer.ts'), `${lines.join('\n')}\n`);
  writeFileSync(
    join(consumer, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { target: 'ES2023', lib: ['ES2023'], module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, noEmit: true, skipLibCheck: false, types: ['node'] }, files: ['consumer.ts'] }),
  );
  const tsc = run(process.execPath, [join(consumer, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.json'], consumer);
  if (!tsc.ok) throw new Error(`type-checking against the shipped .d.ts files failed:\n${tsc.text}`);
  console.log('types ok: strict, NodeNext, skipLibCheck off');
} catch (err) {
  if (failures.length === 0 || !String(err.message).startsWith('packing failed')) failures.push(String(err.message));
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\npackage check failed:\n - ${failures.join('\n - ')}`);
  process.exit(1);
}
console.log(`package check passed: ${packed.map((p) => `${p.name}@${p.manifest.version}`).join(', ')}`);
