// Bundles the island viewer into dist/viewer/: index.html, viewer.css, main.js and worker.js (the miniature), and world.html,
// world.css and world.js (the World explorer). Every reference in the pages is relative, so the folder works from any path it is served under (for example /masia-media-lab/island/).
//
//   node viewer/build.mjs                 static build, minified, into dist/viewer/
//   node viewer/build.mjs --serve         rebuild on change and serve http://localhost:5180/ (--port N for another port)
//   node viewer/build.mjs --out DIR       build into DIR instead (the browser tests build into a folder of their own)
//
// The film's world model is not bundled: the explorer reads it from the editor's asset cache or downloads it from media.masia.to.
import { copyFileSync, mkdirSync, rmSync, watch } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, context } from 'esbuild';
import { noNodeCrypto } from './node-crypto-stub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
/** The value after a flag, or a plain message when the flag is the last word. */
function valueOf(flag) {
  const at = args.indexOf(flag);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (value === undefined || value.startsWith('--')) {
    console.error(`island viewer: ${flag} wants a value, such as ${flag} ${flag === '--out' ? 'some/folder' : '5181'}`);
    process.exit(2);
  }
  return value;
}
const outValue = valueOf('--out');
const out = outValue !== undefined ? resolve(outValue) : resolve(here, '..', 'dist', 'viewer');
const serve = args.includes('--serve');
const portValue = valueOf('--port');
const port = portValue !== undefined ? Number(portValue) : 5180;
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`island viewer: --port wants a whole number from 0 to 65535, not "${portValue}"`);
  process.exit(2);
}

const options = {
  entryPoints: [join(here, 'main.ts'), join(here, 'worker.ts'), join(here, 'viewer.css'), join(here, 'world.ts'), join(here, 'world.css')],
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

const PAGES = ['index.html', 'world.html'];
function copyPage() {
  for (const page of PAGES) copyFileSync(join(here, page), join(out, page));
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
copyPage();

if (serve) {
  const ctx = await context(options);
  await ctx.watch();
  for (const page of PAGES) watch(join(here, page), () => copyPage());
  const { port: p } = await ctx.serve({ servedir: out, port });
  console.log(`island viewer: http://localhost:${p}/ (the World explorer: http://localhost:${p}/world.html)`);
} else {
  await build(options);
  console.log(`island viewer: built into ${out}`);
}
