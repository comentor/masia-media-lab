/**
 * The control pack: the per-frame signals a video model would be conditioned on, exported from the miniature flight.
 * Everything in it is exact by construction — the geometry is known, so beauty, depth, normals, ids and the camera all come
 * out of one draw of one scene, and a model's later output can be scored against them. Nothing here calls a model or a
 * network.
 *
 *   node --experimental-strip-types src/control.ts --out pack                    the whole flight, 1280x720
 *   node --experimental-strip-types src/control.ts --out pack --frames 9..9      one frame
 *   node --experimental-strip-types src/control.ts --out pack --only 9,48,75,159  only these frames
 *   node --experimental-strip-types src/control.ts --out pack --width 640 --height 360
 *   node --experimental-strip-types src/control.ts --out pack --contact contact.jpg   (defaults to the four beat frames)
 *   node --experimental-strip-types src/control.ts --out pack --gpu --seed 7
 *
 * Writes <out>/{beauty,depth,normals,ids}/f0000.png, camera.json and manifest.json. Needs a headless Chromium; unlike the
 * bake it needs no ffmpeg, because the contact sheet is composed in the page.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ControlInfo } from './control-page.ts';
import { runPack } from './control-run.ts';
import { ID_LEGEND } from './pack.ts';

const here = dirname(fileURLToPath(import.meta.url));

runPack<ControlInfo>({
  pageEntry: join(here, 'control-page.ts'),
  global: '__mmlControl',
  legend: ID_LEGEND,
  pack: 'city-control-pack',
  beauty: "the bake's own frame, unchanged: 8-bit sRGB PNG off the canvas, ACES tone mapping at exposure 1.85",
  describe: (info) => `city seed ${info.seed}: hash ${info.geometryHash}, ${info.triangles} triangles, GL ${info.gl}`,
  identity: (info) => ({ seed: info.seed, geometryHash: info.geometryHash, gl: info.gl }),
  extra: (info) => ({ hero: info.hero }),
}).catch((e: unknown) => { console.error(e); process.exit(1); });
