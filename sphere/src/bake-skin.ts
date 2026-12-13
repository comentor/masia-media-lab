/**
 * Re-bake a skin: lay any picture on the scutes by the unwrap the model uses, and get a new atlas.
 *
 * The atlas is one tile of 16 x 10 scute cells: the capsule wears it once (16 x 10 scutes), the home sphere 2 x 2 times (32 x 20).
 * Its UVs are the whole skin's (u = phi / 2pi, v = 1 - theta / pi), so the picture goes on as an equirectangular map: it is cut to
 * the tile's own shape on the capsule (around : pole to pole = 2pi r : pi r = 2 : 1) and stretched over the square atlas, and
 * every cell then gets what a scute has: a dark seam groove on its edges, a bevel lit from the upper left, and a tone of its own.
 *
 * Pure: pixels in, pixels out, no file and no clock; the same input and options give the same bytes. The command around it is
 * `bake-skin-cli.ts`.
 */
import { mulberry32 } from '@masia-media-lab/city/rng';
import { CAPSULE, dims } from './model';

/** 8-bit RGBA, rows from the top. */
export interface Rgba {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** The atlas: one tile of scute cells. */
export const ATLAS = { cols: CAPSULE.cols, rows: CAPSULE.rows } as const;
/** The tile's shape on the body it is made for (around : pole to pole). */
export const TILE_ASPECT = 2;

export interface BakeOptions {
  /** Side of the square atlas, pixels. */
  readonly size?: number;
  /** The picture is already a scute atlas: only resample it (no crop, no seams). */
  readonly asAtlas?: boolean;
  /** Half-width of the seam groove and width of the bevel, metres on a capsule scute at the equator. */
  readonly seamM?: number;
  readonly bevelM?: number;
  /** Tone spread between scutes (0: none, 0.12: +-12 % brightness) and its seed. */
  readonly jitter?: number;
  readonly seed?: number;
}

export const BAKE_DEFAULTS = { size: 1024, asAtlas: false, seamM: 0.018, bevelM: 0.05, jitter: 0.12, seed: 1 } as const;

/** Colour of the seam groove (a dark warm brown, the film atlas's). */
const GROOVE = [52, 42, 36] as const;

/** Mean of the source over the footprint of one output pixel: up to 4 x 4 bilinear taps, so a large picture does not alias. */
function sampler(src: Rgba): (x0: number, y0: number, w: number, h: number, out: number[]) => void {
  const { width: W, height: H, data } = src;
  const px = (x: number, y: number, c: number): number => data[(Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4 + c] as number;
  const bilinear = (x: number, y: number, out: number[]): void => {
    const fx = x - 0.5;
    const fy = y - 0.5;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const ax = fx - ix;
    const ay = fy - iy;
    for (let c = 0; c < 3; c += 1) {
      const top = px(ix, iy, c) * (1 - ax) + px(ix + 1, iy, c) * ax;
      const bot = px(ix, iy + 1, c) * (1 - ax) + px(ix + 1, iy + 1, c) * ax;
      out[c] = (out[c] as number) + top * (1 - ay) + bot * ay;
    }
  };
  return (x0, y0, w, h, out) => {
    const nx = Math.min(4, Math.max(1, Math.ceil(w)));
    const ny = Math.min(4, Math.max(1, Math.ceil(h)));
    out[0] = 0; out[1] = 0; out[2] = 0;
    for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) bilinear(x0 + ((i + 0.5) * w) / nx, y0 + ((j + 0.5) * h) / ny, out);
    const n = nx * ny;
    out[0] = (out[0] as number) / n; out[1] = (out[1] as number) / n; out[2] = (out[2] as number) / n;
  };
}

/** The window of the source that becomes the tile: the largest centred rectangle of the tile's aspect. */
export function coverWindow(w: number, h: number, aspect = TILE_ASPECT): { x: number; y: number; w: number; h: number } {
  return w / h > aspect ? { x: (w - h * aspect) / 2, y: 0, w: h * aspect, h } : { x: 0, y: (h - w / aspect) / 2, w, h: w / aspect };
}

export function bakeSkin(src: Rgba, options: BakeOptions = {}): Rgba {
  const o = { ...BAKE_DEFAULTS, ...options };
  const N = o.size;
  if (!Number.isInteger(N) || N < 16 || N > 8192) throw new Error(`bake-skin: size ${N} is not an integer in 16..8192`);
  if (src.width < 1 || src.height < 1 || src.data.length !== src.width * src.height * 4) throw new Error('bake-skin: the picture is not w x h RGBA');
  const win = o.asAtlas ? { x: 0, y: 0, w: src.width, h: src.height } : coverWindow(src.width, src.height);
  const sx = win.w / N;
  const sy = win.h / N;
  const sample = sampler(src);
  const d = dims();
  // A capsule scute at the equator, metres: the seam and bevel widths are measured on it.
  const cellW = d.cr * d.cdPhi;
  const cellH = d.cr * d.cdTheta;
  const rng = mulberry32(o.seed);
  const tone = Array.from({ length: ATLAS.cols * ATLAS.rows }, () => 1 + o.jitter * (2 * rng() - 1));
  const out = new Uint8Array(N * N * 4);
  const rgb = [0, 0, 0];
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      sample(win.x + x * sx, win.y + y * sy, sx, sy, rgb);
      let [r, g, b] = rgb as [number, number, number];
      if (!o.asAtlas) {
        const u = ((x + 0.5) / N) * ATLAS.cols;
        const v = ((y + 0.5) / N) * ATLAS.rows;
        const cx = Math.min(ATLAS.cols - 1, Math.floor(u));
        const cy = Math.min(ATLAS.rows - 1, Math.floor(v));
        // Distance to each edge of the cell, metres on the scute.
        const left = (u - cx) * cellW;
        const right = (cx + 1 - u) * cellW;
        const top = (v - cy) * cellH;
        const bottom = (cy + 1 - v) * cellH;
        const edge = Math.min(left, right, top, bottom);
        let k = tone[cy * ATLAS.cols + cx] as number;
        if (edge < o.bevelM + o.seamM) {
          // The bevel: the upper and left edges catch the key light, the lower and right fall away from it.
          const w = 1 - Math.max(0, edge - o.seamM) / o.bevelM;
          k *= Math.min(left, top) <= Math.min(right, bottom) ? 1 + 0.16 * w : 1 - 0.22 * w;
        }
        r *= k; g *= k; b *= k;
        if (edge < o.seamM) {
          const a = Math.min(1, (o.seamM - edge) / (o.seamM * 0.5));
          r += (GROOVE[0] - r) * a; g += (GROOVE[1] - g) * a; b += (GROOVE[2] - b) * a;
        }
      }
      const i = (y * N + x) * 4;
      out[i] = Math.max(0, Math.min(255, Math.round(r)));
      out[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
      out[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
      out[i + 3] = 255;
    }
  }
  return { width: N, height: N, data: out };
}
