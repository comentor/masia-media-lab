/**
 * The picture behind the contrast skin: a 2:1 map (around x pole to pole) of warm diagonal stripes, a yellow equator band and
 * magenta poles, nothing like the film's blue scutes, so a frame in one skin cannot be taken for the other.
 *
 *   pnpm --filter @masia-media-lab/sphere skin:contrast-source     writes skins/src/contrast-source.png (1024 x 512)
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Rgba } from './bake-skin';
import { encodeImage } from './codec';

const ORANGE = [255, 106, 19] as const;
const PURPLE = [43, 15, 76] as const;
const YELLOW = [255, 214, 64] as const;
const MAGENTA = [214, 38, 160] as const;

export function contrastSource(w = 1024, h = 512): Rgba {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const lat = 90 - (180 * (y + 0.5)) / h;
    for (let x = 0; x < w; x += 1) {
      const stripe = Math.floor(((x + y * 0.6) / w) * 12) % 2 === 0;
      let c: readonly number[] = stripe ? ORANGE : PURPLE;
      if (Math.abs(lat) < 7) c = YELLOW;
      if (Math.abs(lat) > 70) c = MAGENTA;
      const i = (y * w + x) * 4;
      data[i] = c[0] as number; data[i + 1] = c[1] as number; data[i + 2] = c[2] as number; data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

if (process.argv[1] && /contrast-source\.ts$/.test(process.argv[1])) {
  const out = resolve(import.meta.dirname, '../skins/src/contrast-source.png');
  writeFileSync(out, encodeImage(contrastSource(), 'png'));
  console.log(`wrote ${out}`);
}
