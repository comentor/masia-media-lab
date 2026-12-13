// Bundles the island viewer into dist/viewer/: index.html, viewer.css, main.js and worker.js. Every reference in the page
// is relative, so the folder works from any path it is served under (for example /masia-media-lab/island/).
//
//   node viewer/build.mjs                 static build, minified, into dist/viewer/
//   node viewer/build.mjs --serve         rebuild on change and serve http://localhost:5180/ (--port N for another port)
//   node viewer/build.mjs --out DIR       build into DIR instead (the browser tests build into a folder of their own)
//
// The film island's model is not bundled: the page downloads it from media.masia.to when asked for.
import { copyFileSync, mkdirSync, rmSync, watch } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, context } from 'esbuild';
import { noNodeCrypto } from './node-crypto-stub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const outArg = args.indexOf('--out');
const out = outArg >= 0 ? resolve(args[outArg + 1]) : resolve(here, '..', 'dist', 'viewer');
const serve = args.includes('--serve');
const portArg = args.indexOf('--port');
const port = portArg >= 0 ? Number(args[portArg + 1]) : 5180;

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
