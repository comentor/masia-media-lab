// The viewer: src/viewer.ts bundled by esbuild next to viewer/index.html and viewer/viewer.css; the pictures come from
// media/ of the package.
//
//   node src/viewer-build.mjs                  static build into dist/viewer/: index.html, viewer.js, viewer.css and a copy
//                                              of media/, relative paths only, so the folder works from any sub-path
//   node src/viewer-build.mjs --serve          dev server on http://127.0.0.1:5184/, rebuilds on save and reloads the page,
//                                              opens the browser
//   node src/viewer-build.mjs --serve --port 5185 --no-open
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, context } from 'esbuild';

const root = resolve(fileURLToPath(import.meta.url), '../..');
export const VIEWER_DIST = resolve(root, 'dist/viewer');
export const VIEWER_PORT = 5184;

function options({ outdir, write, dev }) {
  return {
    entryPoints: [
      { in: resolve(root, 'src/viewer.ts'), out: 'viewer' },
      { in: resolve(root, 'viewer/viewer.css'), out: 'viewer' },
      { in: resolve(root, 'viewer/index.html'), out: 'index' },
    ],
    loader: { '.html': 'copy' },
    bundle: true, format: 'iife', target: ['chrome120', 'firefox120', 'safari16'], outdir, write,
    minify: !dev, sourcemap: dev ? 'linked' : false, legalComments: dev ? 'none' : 'eof', logLevel: 'warning',
    banner: dev ? { js: "if (!location.search.includes('headless')) new EventSource('/esbuild').addEventListener('change', () => location.reload());" } : undefined,
  };
}

/** Build the viewer into `outdir` (emptied first), with media/ copied next to it. */
export async function buildViewer({ outdir = VIEWER_DIST } = {}) {
  const r = await build(options({ outdir, write: false, dev: false }));
  rmSync(outdir, { recursive: true, force: true });
  const names = [];
  for (const f of r.outputFiles) {
    mkdirSync(dirname(f.path), { recursive: true });
    writeFileSync(f.path, f.contents);
    names.push(relative(outdir, f.path).replaceAll('\\', '/'));
  }
  cpSync(resolve(root, 'media'), join(outdir, 'media'), { recursive: true });
  return [...names, 'media/'];
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' }).on('error', () => {}).unref();
}

/**
 * Dev server: the bundle is served from memory at the package root, so `media/...` resolves to the files on disk.
 * Returns the URL and a stop function.
 */
export async function serveViewer({ port = VIEWER_PORT, open = true, quiet = false } = {}) {
  const ctx = await context(options({ outdir: root, write: false, dev: true }));
  await ctx.watch();
  const s = await ctx.serve({ host: '127.0.0.1', servedir: root, ...(port ? { port } : {}) });
  const url = `http://127.0.0.1:${s.port}/`;
  if (!quiet) console.log(`pickup viewer: ${url}  (rebuilds on save; Ctrl+C stops)`);
  if (open) openBrowser(url);
  return { url, stop: () => ctx.dispose() };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback; };
  if (args.includes('--serve')) {
    await serveViewer({ port: Number(opt('port', String(VIEWER_PORT))), open: !args.includes('--no-open') });
  } else {
    const files = await buildViewer();
    console.log(`wrote ${relative(process.cwd(), VIEWER_DIST) || '.'}: ${files.sort().join(', ')}`);
  }
}
