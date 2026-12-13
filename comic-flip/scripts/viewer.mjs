// The viewer: src/viewer.ts bundled by esbuild and served with the package folder, so the page reads media/ as it is.
//
//   node scripts/viewer.mjs              http://127.0.0.1:5190/viewer/ — rebuilds on save, reloads the page
//   node scripts/viewer.mjs --port 5199
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { context } from 'esbuild';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const i = process.argv.indexOf('--port');
const port = i >= 0 ? Number(process.argv[i + 1]) : 5190;
const ctx = await context({
  entryPoints: [resolve(root, 'src/viewer.ts')],
  outfile: resolve(root, 'viewer/build/viewer.js'),
  bundle: true, format: 'esm', target: ['chrome120', 'firefox120', 'safari16'], sourcemap: 'linked', write: false, logLevel: 'warning',
  banner: { js: "new EventSource('/esbuild').addEventListener('change', () => location.reload());" },
});
await ctx.watch();
await ctx.serve({ host: '127.0.0.1', port, servedir: root });
console.log(`comic-flip viewer: http://127.0.0.1:${port}/viewer/`);
