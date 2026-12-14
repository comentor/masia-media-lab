/**
 * The adapter with no model: for tests and CI, and to try the pass end to end on a machine with no GPU. It answers with the pack's own
 * frames, re-graded (a gain, a lift, a seeded grain): the shapes stay where the pack has them, as a model that kept the geometry would
 * leave them. The same pack and seed give the same bytes. `shiftPx` moves the picture sideways by that many pixels, on every frame or on
 * the clip places `shiftFrames` lists: a model that drew the shapes in the wrong place, for a check to catch. With `control: 'off'` it is
 * given what a model without the control layers is given, the first frame alone, and answers it on every frame: the bench's other side.
 * A step of a steered clip (steer.ts) gives it the frame to start on (`firstFrame`): its frame 0 is that picture, unchanged, and the rest
 * the pack's as always. `shiftSeeds` limits the move to those seeds: one trial of a step drawn off its shapes, the others not.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePng, type PngPixels } from '@masia-media-lab/gates';
import { encodePng, rng, shiftRgba, type Rgba } from '@masia-media-lab/gen';
import type { AdapterConfig, ModelAdapter } from '../adapter.ts';
import { controlOf, type ControlSwitch } from '../hosted.ts';
import { framePath } from '../pack.ts';

export interface FakeConfig {
  /** Move the picture this many pixels to the right (0: not at all). */
  readonly shiftPx: number;
  /** The clip places (0-based) to move; empty: every frame. */
  readonly shiftFrames: readonly number[];
  /** The seeds whose clips are moved; empty: every seed. */
  readonly shiftSeeds: readonly number[];
  /** The grain's amplitude, luma levels either way. */
  readonly grain: number;
  /** off: the first frame alone, held. */
  readonly control: ControlSwitch;
}

export const FAKE_DEFAULTS: FakeConfig = { shiftPx: 0, shiftFrames: [], shiftSeeds: [], grain: 6, control: 'on' };

/** A PNG of any layout the gates read (grey, grey + alpha, RGB, RGBA, palette; 8 or 16 bits) as 8-bit RGBA. */
export function rgbaOf(img: PngPixels): Rgba {
  const { width, height, channels, samples, palette } = img;
  const shift = img.depth === 16 ? 8 : 0;
  const data = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p += 1) {
    const s = p * channels;
    let r: number, g: number, b: number, a = 255;
    if (palette) {
      const c = palette[samples[s]!] ?? 0;
      r = (c >> 16) & 255; g = (c >> 8) & 255; b = c & 255;
    } else if (channels < 3) {
      r = g = b = samples[s]! >> shift;
      if (channels === 2) a = samples[s + 1]! >> shift;
    } else {
      r = samples[s]! >> shift; g = samples[s + 1]! >> shift; b = samples[s + 2]! >> shift;
      if (channels === 4) a = samples[s + 3]! >> shift;
    }
    data[p * 4] = r; data[p * 4 + 1] = g; data[p * 4 + 2] = b; data[p * 4 + 3] = a;
  }
  return { width, height, data };
}

/** The re-grade: 0.85 of the level, lifted by 12, with a grain of `grain` levels either way drawn from the seed and the frame's place. */
export function regrade(img: Rgba, seed: number, place: number, grain: number): Rgba {
  const next = rng((seed * 1_000_003 + place * 7919) >>> 0);
  const out = new Uint8Array(img.data.length);
  for (let p = 0; p < img.width * img.height; p += 1) {
    const n = (next() * 2 - 1) * grain;
    for (let c = 0; c < 3; c += 1) out[p * 4 + c] = Math.max(0, Math.min(255, Math.round(img.data[p * 4 + c]! * 0.85 + 12 + n)));
    out[p * 4 + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

const numberOf = (v: unknown, what: string, fallback: number): number => {
  if (v === undefined) return fallback;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) throw new Error(`fake: ${what} is a number, got "${String(v)}"`);
  return n;
};

export function fakeConfigOf(config: AdapterConfig): FakeConfig {
  const shiftPx = numberOf(config['shiftPx'], 'shiftPx', FAKE_DEFAULTS.shiftPx);
  if (!Number.isInteger(shiftPx) || Math.abs(shiftPx) > 512) throw new Error(`fake: shiftPx is a whole number of pixels, -512 to 512, got ${shiftPx}`);
  const grain = numberOf(config['grain'], 'grain', FAKE_DEFAULTS.grain);
  if (grain < 0 || grain > 64) throw new Error(`fake: grain is 0 to 64 levels, got ${grain}`);
  const listOf = (key: string, what: string): number[] => {
    const raw = config[key];
    const out = raw === undefined || raw === '' ? [] : String(raw).split(',').map((s) => numberOf(s.trim(), `a ${what} in ${key}`, 0));
    if (!out.every((n) => Number.isInteger(n) && n >= 0)) throw new Error(`fake: ${key} lists ${what}s, whole numbers from 0`);
    return out;
  };
  return { shiftPx, shiftFrames: listOf('shiftFrames', 'clip place'), shiftSeeds: listOf('shiftSeeds', 'seed'), grain, control: controlOf('fake', config) };
}

const movedOf = (c: FakeConfig): string => (c.shiftPx !== 0 ? `moved ${c.shiftPx} px on ${c.shiftFrames.length === 0 ? 'every frame' : `places ${c.shiftFrames.join(', ')}`}${c.shiftSeeds.length > 0 ? ` of seeds ${c.shiftSeeds.join(', ')}` : ''}` : 'not moved');

/** The job: the frames it wrote into its folder, as a model's job is the result it will be asked for. */
export interface FakeJob {
  readonly files: readonly string[];
  readonly note: string;
}

const fake: ModelAdapter<FakeJob> = {
  id: 'fake',
  needsEnv: [],
  describe(config) {
    const c = fakeConfigOf(config);
    return { model: 'fake', needs: 'nothing', deterministic: true, steps: { start: c.control === 'on', minNew: 1, multipleOf: 1 }, what: `no model: the pack's own ${c.control === 'off' ? 'first frame, held,' : 'frames,'} re-graded with a seeded grain of ${c.grain} levels${c.shiftPx !== 0 ? `, ${movedOf(c)}` : ''}` };
  },
  async submit(pack, opts) {
    const c = fakeConfigOf(opts.config);
    if (opts.firstFrame !== undefined && c.control === 'off') throw new Error('fake: a clip started on a given frame goes with the control on');
    const dir = join(opts.out, 'fake');
    const moved = c.shiftSeeds.length === 0 || c.shiftSeeds.includes(opts.seed);
    await mkdir(dir, { recursive: true });
    const files: string[] = [];
    for (let place = 0; place < pack.written.length; place += 1) {
      const file = join(dir, `${String(place).padStart(4, '0')}.png`);
      files.push(file);
      if (place === 0 && opts.firstFrame !== undefined) {
        await writeFile(file, opts.firstFrame);
        continue;
      }
      let img = rgbaOf(decodePng(await readFile(framePath(pack, 'frames', pack.written[c.control === 'off' ? 0 : place]!))));
      if (c.shiftPx !== 0 && moved && (c.shiftFrames.length === 0 || c.shiftFrames.includes(place))) img = shiftRgba(img, c.shiftPx);
      await writeFile(file, encodePng(regrade(img, opts.seed, place, c.grain)));
    }
    opts.progress(`fake: ${files.length} frames from the pack's own${c.control === 'off' ? ' first' : ''}${opts.firstFrame !== undefined ? ', started on the frame given' : ''}, seed ${opts.seed}`);
    return { files, note: c.control === 'off' ? `the first frame held, ${movedOf(c)}` : movedOf(c) };
  },
  async poll(job) {
    return { state: 'done', frames: await Promise.all(job.files.map(async (f) => new Uint8Array(await readFile(f)))), notes: [job.note] };
  },
};

export default fake;
