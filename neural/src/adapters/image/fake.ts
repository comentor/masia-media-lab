/**
 * The image model with no model: for tests, CI and a first try of the keyframes on a machine with no GPU. Its picture of a keyframe is the
 * pack's own frame, given a look drawn from the seed (a gain, a lift and a tint per channel) and a seeded grain, so two seeds give two
 * candidates that differ to the eye and keep every shape. The same frame and seed give the same bytes. `shiftPx` moves the picture sideways:
 * a candidate that drew the shapes in the wrong place, for the shape gate to catch.
 */
import { readFile } from 'node:fs/promises';
import { decodePng } from '@masia-media-lab/gates';
import { encodePng, rng, shiftRgba, type Rgba } from '@masia-media-lab/gen';
import type { AdapterConfig } from '../../adapter.ts';
import type { ImageAdapter } from '../../image-adapter.ts';
import { rgbaOf } from '../fake.ts';

export interface FakeImageConfig {
  readonly shiftPx: number;
  readonly grain: number;
}

const numberOf = (v: unknown, what: string, fallback: number): number => {
  if (v === undefined) return fallback;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) throw new Error(`fake image: ${what} is a number, got "${String(v)}"`);
  return n;
};

export function fakeImageConfigOf(config: AdapterConfig): FakeImageConfig {
  const shiftPx = numberOf(config['shiftPx'], 'shiftPx', 0);
  if (!Number.isInteger(shiftPx) || Math.abs(shiftPx) > 512) throw new Error(`fake image: shiftPx is a whole number of pixels, -512 to 512, got ${shiftPx}`);
  const grain = numberOf(config['grain'], 'grain', 3);
  if (grain < 0 || grain > 64) throw new Error(`fake image: grain is 0 to 64 levels, got ${grain}`);
  return { shiftPx, grain };
}

/** The seed's look: a gain of 0.7 to 1, a lift of 0 to 30 levels, and a tint of 0.8 to 1.15 on each channel. */
export function lookOf(seed: number): { readonly gain: number; readonly lift: number; readonly tint: readonly [number, number, number] } {
  const next = rng((seed * 2_654_435_761) >>> 0);
  return { gain: 0.7 + 0.3 * next(), lift: Math.round(30 * next()), tint: [0.8 + 0.35 * next(), 0.8 + 0.35 * next(), 0.8 + 0.35 * next()] };
}

/** The pack's frame in the seed's look, with a grain of `grain` levels either way drawn from the seed. */
export function lookedAt(img: Rgba, seed: number, grain: number): Rgba {
  const { gain, lift, tint } = lookOf(seed);
  const next = rng((seed * 1_000_003 + 17) >>> 0);
  const out = new Uint8Array(img.data.length);
  for (let p = 0; p < img.width * img.height; p += 1) {
    const n = (next() * 2 - 1) * grain;
    for (let c = 0; c < 3; c += 1) out[p * 4 + c] = Math.max(0, Math.min(255, Math.round(img.data[p * 4 + c]! * gain * tint[c]! + lift + n)));
    out[p * 4 + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

const fakeImage: ImageAdapter<{ readonly image: string; readonly seed: number; readonly config: FakeImageConfig }> = {
  id: 'fake',
  needsEnv: [],
  describe(config) {
    const c = fakeImageConfigOf(config);
    return { model: 'fake-image', needs: 'nothing', deterministic: true, what: `no model: the pack's own frame in a look drawn from the seed, with a grain of ${c.grain} levels${c.shiftPx !== 0 ? `, moved ${c.shiftPx} px` : ''}` };
  },
  async submit(control, opts) {
    return { image: control.files.picture, seed: opts.seed, config: fakeImageConfigOf(opts.config) };
  },
  async poll(job) {
    let img = rgbaOf(decodePng(await readFile(job.image)));
    if (job.config.shiftPx !== 0) img = shiftRgba(img, job.config.shiftPx);
    return { state: 'done', image: encodePng(lookedAt(img, job.seed, job.config.grain)), notes: [job.config.shiftPx !== 0 ? `moved ${job.config.shiftPx} px` : 'not moved'] };
  },
};

export default fakeImage;
