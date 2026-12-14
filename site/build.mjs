// Builds the site GitHub Pages serves: the index page from site/page/, and the two 3D viewers, each built by its own
// package's `build:viewer` script and copied as it is. Every path in the result is relative, so it works under the
// project prefix (/masia-media-lab/) as well as anywhere else.
//
//   node build.mjs                 into site/dist/ (git-ignored); `pnpm site` from the repository root runs this
//   node build.mjs --out <folder>
//
//   dist/index.html, site.css, media/   the index (site/page/)
//   dist/city/                          city/dist/viewer/
//   dist/island/                        island/dist/viewer/
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_DIST } from './serve.mjs';

const here = resolve(fileURLToPath(import.meta.url), '..');
const repo = resolve(here, '..');

/** Each viewer: the package that builds it, where its `build:viewer` writes, and the folder it gets on the site. */
export const VIEWERS = [
  { pkg: '@masia-media-lab/city', from: 'city/dist/viewer', to: 'city' },
  { pkg: '@masia-media-lab/island', from: 'island/dist/viewer', to: 'island' },
];

/**
 * Build the viewers and assemble the site in `out`, which is emptied first. Returns every file with its size in bytes.
 * `quiet` keeps the builds' output, and shows it only if they fail.
 */
export function buildSite(out = SITE_DIST, { quiet = false } = {}) {
  // one command line through a shell, because pnpm is a .cmd file on Windows; the words in it are the constants above
  const command = ['pnpm', ...VIEWERS.map((v) => `--filter ${v.pkg}`), 'run build:viewer'].join(' ');
  const r = spawnSync(command, { cwd: repo, stdio: quiet ? 'pipe' : 'inherit', encoding: 'utf8', shell: true });
  if (r.status !== 0) {
    const said = quiet ? `\n${r.stdout ?? ''}${r.stderr ?? ''}` : '';
    throw new Error(`the viewer builds failed (pnpm exited with ${r.status ?? r.signal ?? r.error?.message})${said}`);
  }

  rmSync(out, { recursive: true, force: true });
  cpSync(join(here, 'page'), out, { recursive: true });
  for (const v of VIEWERS) {
    const from = join(repo, v.from);
    if (!existsSync(join(from, 'index.html'))) throw new Error(`${v.from}/index.html is missing after ${v.pkg} build:viewer`);
    cpSync(from, join(out, v.to), { recursive: true });
  }
  return listFiles(out);
}

function listFiles(dir, root = dir) {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((d) => (d.isDirectory() ? listFiles(join(dir, d.name), root) : [{ path: relative(root, join(dir, d.name)).replaceAll('\\', '/'), bytes: statSync(join(dir, d.name)).size }]));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--out');
  const out = i >= 0 && args[i + 1] ? resolve(args[i + 1]) : SITE_DIST;
  const files = buildSite(out);
  const width = Math.max(...files.map((f) => f.path.length));
  console.log(`\nsite: ${relative(process.cwd(), out) || '.'}`);
  for (const f of files) console.log(`  ${f.path.padEnd(width)}  ${(f.bytes / 1024).toFixed(1).padStart(7)} KiB`);
  console.log(`  ${files.length} files, ${(files.reduce((s, f) => s + f.bytes, 0) / 1024).toFixed(1)} KiB`);
}
