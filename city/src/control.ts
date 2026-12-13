/**
 * The control pack: the per-frame signals a video model would be conditioned on, exported from the city's flight (the zoom-out,
 * 40 s at 30 fps = 1200 frames, unless --flight names another).
 * Everything in it is exact by construction — the geometry is known, so beauty, depth, normals, ids and the camera all come
 * out of one draw of one scene, and a model's later output can be scored against them. Nothing here calls a model or a
 * network.
 *
 *   node --experimental-strip-types src/control.ts --out pack                    the whole flight, 1280x720
 *   node --experimental-strip-types src/control.ts --out pack --frames 9..9      one frame
 *   node --experimental-strip-types src/control.ts --out pack --only 9,48,75,159  only these frames
 *   node --experimental-strip-types src/control.ts --out pack --flight mini --frames 0..179   the 6 s miniature (zoomout, short or mini)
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
import { cliOf, runPack } from './control-run.ts';
import { ID_LEGEND } from './pack.ts';

const here = dirname(fileURLToPath(import.meta.url));
/** The flight by name (zoomout, short, mini); left out, the page plays the default one. */
const flightName = cliOf(process.argv.slice(2)).opt('flight');

runPack<ControlInfo>({
  pageEntry: join(here, 'control-page.ts'),
  global: '__mmlControl',
  ...(flightName !== undefined ? { initExtra: { flight: flightName } } : {}),
  legend: ID_LEGEND,
  pack: 'city-control-pack',
  beauty: "the bake's own frame, unchanged: 8-bit sRGB PNG off the canvas, ACES tone mapping at exposure 1.85",
  describe: (info) => `city seed ${info.seed} (${info.flight}): hash ${info.geometryHash}, ${info.triangles} triangles, GL ${info.gl}`,
  identity: (info) => ({ seed: info.seed, flight: info.flight, geometryHash: info.geometryHash, gl: info.gl }),
  extra: (info) => ({ hero: info.hero }),
}).catch((e: unknown) => { console.error(e); process.exit(1); });
