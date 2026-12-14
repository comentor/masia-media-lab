// The viewer: src/viewer.ts bundled by esbuild next to viewer/index.html and viewer/viewer.css; the two skins are copied
// beside it (esbuild's file loader), so the folder is complete.
//
//   node src/viewer-build.mjs                  static build into dist/viewer/, relative paths only (works from any sub-path)
//   node src/viewer-build.mjs --serve          dev server on http://127.0.0.1:5181/, rebuilds on save and reloads the page,
//                                              opens the browser
//   node src/viewer-build.mjs --serve --port 5182 --no-open
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, context } from 'esbuild';

const root = resolve(fileURLToPath(import.meta.url), '../..');
export const VIEWER_DIST = resolve(root, 'dist/viewer');
export const VIEWER_PORT = 5181;

function options({ outdir, write, dev }) {
  return {
    entryPoints: [
      { in: resolve(root, 'src/viewer.ts'), out: 'viewer' },
      { in: resolve(root, 'viewer/viewer.css'), out: 'viewer' },
      { in: resolve(root, 'viewer/index.html'), out: 'index' },
    ],
    loader: { '.html': 'copy', '.jpg': 'file' },
    assetNames: 'skins/[name]-[hash]',
    bundle: true, format: 'iife', target: ['chrome120', 'firefox120', 'safari16'], outdir, write,
    minify: !dev, sourcemap: dev ? 'linked' : false, legalComments: dev ? 'none' : 'eof', logLevel: 'warning',
    banner: dev ? { js: "new EventSource('/esbuild').addEventListener('change', () => location.reload());" } : undefined,
  };
}

/** Build the viewer; the files come back by their path in the folder. With `write` (the default) the folder is emptied and written. */
export async function buildViewer({ outdir = VIEWER_DIST, write = true } = {}) {
  const r = await build(options({ outdir, write: false, dev: false }));
  const files = new Map(r.outputFiles.map((f) => [relative(outdir, f.path).replaceAll('\\', '/'), f.contents]));
  if (write) {
    rmSync(outdir, { recursive: true, force: true });
    for (const [name, contents] of files) {
      mkdirSync(dirname(join(outdir, name)), { recursive: true });
      writeFileSync(join(outdir, name), contents);
    }
  }
  return files;
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' }).on('error', () => {}).unref();
}

async function serve(args) {
  const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback; };
  const outdir = resolve(root, 'dist/viewer-dev');
  const ctx = await context(options({ outdir, write: false, dev: true }));
  await ctx.watch();
  const { port } = await ctx.serve({ host: '127.0.0.1', port: Number(opt('port', String(VIEWER_PORT))) });
  const url = `http://127.0.0.1:${port}/`;
  console.log(`sphere viewer: ${url}  (rebuilds on save; Ctrl+C stops)`);
  if (!args.includes('--no-open')) openBrowser(url);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--serve')) {
    await serve(args);
  } else {
    const files = await buildViewer();
    console.log(`wrote ${relative(process.cwd(), VIEWER_DIST) || '.'}: ${[...files.keys()].sort().join(', ')}`);
  }
}
