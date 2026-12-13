// The motion measures of a flight, printed: how fast and how evenly the view turns, the target slides, the distance changes
// and the image twists, frame by frame (see motion.ts for what each number is). Pure maths, no browser.
//
//   node src/measure.mjs                 every flight of the city, seed 1
//   node src/measure.mjs --seed 7        another city
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const r = await build({
  entryPoints: [join(here, 'measure-run.ts')], bundle: true, format: 'esm', platform: 'node', target: 'node22', write: false,
  logLevel: 'silent', legalComments: 'none',
});
await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].contents).toString('base64')}`);
