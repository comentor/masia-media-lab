// Bundles the island viewer into dist/viewer/: index.html, viewer.css, main.js and worker.js. Every reference in the page
// is relative, so the folder works from any path it is served under (for example /masia-media-lab/island/).
//
//   node viewer/build.mjs                 static build, minified, into dist/viewer/
//   node viewer/build.mjs --serve         rebuild on change and serve http://localhost:5180/ (--port N for another port)
//
// The film island's model is not bundled: the page downloads it from media.masia.to when asked for.
import { copyFileSync, mkdirSync, rmSync, watch } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, context } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '..', 'dist', 'viewer');
const args = process.argv.slice(2);
const serve = args.includes('--serve');
const portArg = args.indexOf('--port');
const port = portArg >= 0 ? Number(args[portArg + 1]) : 5180;

// src/rng.ts imports node:crypto for hashGrid, which the page never calls (it digests the same bytes with WebCrypto).
// The browser bundle gets a stand-in that fails loudly if it ever is called.
const noNodeCrypto = {
  name: 'no-node-crypto',
  setup(b) {
    b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: 'node:crypto', namespace: 'browser-stub' }));
    b.onLoad({ filter: /.*/, namespace: 'browser-stub' }, () => ({
      contents: 'export function createHash() { throw new Error("node:crypto is not available in the browser"); }',
      loader: 'js',
    }));
  },
};

const options = {
  entryPoints: [join(here, 'main.ts'), join(here, 'worker.ts'), join(here, 'viewer.css')],
  outdir: out,
  entryNames: '[name]',
  bundle: true,
  format: 'iife',
  target: ['es2022', 'safari16'],
  minify: !serve,
  sourcemap: serve ? 'inline' : false,
  legalComments: 'eof',
  logLevel: 'info',
  plugins: [noNodeCrypto],
};

function copyPage() {
  copyFileSync(join(here, 'index.html'), join(out, 'index.html'));
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
copyPage();

if (serve) {
  const ctx = await context(options);
  await ctx.watch();
  watch(join(here, 'index.html'), () => copyPage());
  const { port: p } = await ctx.serve({ servedir: out, port });
  console.log(`island viewer: http://localhost:${p}/`);
} else {
  await build(options);
  console.log(`island viewer: built into ${out}`);
}
