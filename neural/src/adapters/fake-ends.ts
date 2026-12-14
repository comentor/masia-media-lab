/**
 * The video model with no model that takes a first and a last frame (`ends`): for a segment between two approved keyframes, in tests, CI and
 * on a machine with no GPU. Its clip is the pack's own frames of the segment, graded from the first frame's look to the last frame's:
 *
 *   look       per channel, the gain and lift that best turn the pack's first frame into the first frame it was given (least squares), and
 *              the same at the last; frame i of n gets the two blended at i / (n - 1)
 *   residual   what that grade does not say of the given frame (its grain, a detail the pack does not have): added back at full strength on
 *              the end it belongs to and faded out linearly towards the other, so frame 0 is the first frame and frame n - 1 the last
 *   grain      then a seeded grain of `grain` levels (2) on every frame, the ends too: no model gives back its input's exact pixels
 *
 * The shapes are the pack's, so the shape gate passes where the pack's own frames do; the ends are the given frames to within the grain, so
 * the seams hold. The same pack, ends and seed give the same bytes. `shiftPx` moves the picture sideways on every frame or on the clip places
 * `shiftFrames` lists (as `fake` does): a model that drew the shapes in the wrong place, or ended away from the approved frame.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePng } from '@masia-media-lab/gates';
import { encodePng, rng, shiftRgba, type Rgba } from '@masia-media-lab/gen';
import type { ModelAdapter } from '../adapter.ts';
import { framePath } from '../pack.ts';
import { fakeConfigOf, rgbaOf, type FakeConfig } from './fake.ts';

/** Per channel, the gain and lift that turn `src` into `dst` best (least squares over every pixel); gain 1 on a flat channel. */
export function gradeOf(src: Rgba, dst: Rgba): { readonly gain: readonly number[]; readonly lift: readonly number[] } {
  if (src.width !== dst.width || src.height !== dst.height) throw new Error(`fake-ends: a ${dst.width}x${dst.height} end for a ${src.width}x${src.height} pack`);
  const n = src.width * src.height;
  const gain: number[] = [];
  const lift: number[] = [];
  for (let c = 0; c < 3; c += 1) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let p = 0; p < n; p += 1) {
      const x = src.data[p * 4 + c]!;
      const y = dst.data[p * 4 + c]!;
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    const varX = sxx / n - (sx / n) ** 2;
    const g = varX > 1e-6 ? (sxy / n - (sx / n) * (sy / n)) / varX : 1;
    gain.push(g);
    lift.push(sy / n - g * (sx / n));
  }
  return { gain, lift };
}

/** The clip: frame i of the pack graded by the blend of the two ends' grades, the ends' residuals faded across, a seeded grain. */
export function framesBetween(pack: readonly Rgba[], first: Rgba, last: Rgba, seed: number, c: FakeConfig): Rgba[] {
  const n = pack.length;
  if (n < 2) throw new Error(`fake-ends: a segment has two frames or more, this one ${n}`);
  const g0 = gradeOf(pack[0]!, first);
  const g1 = gradeOf(pack[n - 1]!, last);
  const residual = (src: Rgba, dst: Rgba, g: ReturnType<typeof gradeOf>): Float32Array => {
    const r = new Float32Array(src.width * src.height * 3);
    for (let p = 0; p < src.width * src.height; p += 1) for (let k = 0; k < 3; k += 1) r[p * 3 + k] = dst.data[p * 4 + k]! - (g.gain[k]! * src.data[p * 4 + k]! + g.lift[k]!);
    return r;
  };
  const r0 = residual(pack[0]!, first, g0);
  const r1 = residual(pack[n - 1]!, last, g1);
  return pack.map((src, i) => {
    const t = i / (n - 1);
    const next = rng((seed * 1_000_003 + i * 7919 + 101) >>> 0);
    const data = new Uint8Array(src.data.length);
    for (let p = 0; p < src.width * src.height; p += 1) {
      const grain = (next() * 2 - 1) * c.grain;
      for (let k = 0; k < 3; k += 1) {
        const gain = g0.gain[k]! * (1 - t) + g1.gain[k]! * t;
        const lift = g0.lift[k]! * (1 - t) + g1.lift[k]! * t;
        const v = gain * src.data[p * 4 + k]! + lift + (1 - t) * r0[p * 3 + k]! + t * r1[p * 3 + k]! + grain;
        data[p * 4 + k] = Math.max(0, Math.min(255, Math.round(v)));
      }
      data[p * 4 + 3] = 255;
    }
    const img = { width: src.width, height: src.height, data };
    return c.shiftPx !== 0 && (c.shiftFrames.length === 0 || c.shiftFrames.includes(i)) ? shiftRgba(img, c.shiftPx) : img;
  });
}

/** The job: the frames it wrote into its folder, as `fake`'s job is. */
interface FakeEndsJob {
  readonly files: readonly string[];
  readonly note: string;
}

const config = (raw: Parameters<typeof fakeConfigOf>[0]): FakeConfig => fakeConfigOf({ grain: 2, ...raw });
const movedOf = (c: FakeConfig): string => (c.shiftPx !== 0 ? `moved ${c.shiftPx} px on ${c.shiftFrames.length === 0 ? 'every frame' : `places ${c.shiftFrames.join(', ')}`}` : 'not moved');

const fakeEnds: ModelAdapter<FakeEndsJob> = {
  id: 'fake-ends',
  needsEnv: [],
  describe(raw) {
    const c = config(raw);
    return {
      model: 'fake-ends',
      needs: 'nothing',
      deterministic: true,
      ends: true,
      what: `no model: the pack's own frames, graded from the first frame's look to the last frame's, with a grain of ${c.grain} levels${c.shiftPx !== 0 ? `, ${movedOf(c)}` : ''}`,
    };
  },
  async submit(pack, opts) {
    if (!opts.firstFrame || !opts.lastFrame) throw new Error('fake-ends: it runs a segment between two approved keyframes, and was given no first or no last frame');
    const c = config(opts.config);
    const frames = await Promise.all(pack.written.map(async (n) => rgbaOf(decodePng(await readFile(framePath(pack, 'frames', n))))));
    const clip = framesBetween(frames, rgbaOf(decodePng(opts.firstFrame)), rgbaOf(decodePng(opts.lastFrame)), opts.seed, c);
    const dir = join(opts.out, 'fake-ends');
    await mkdir(dir, { recursive: true });
    const files: string[] = [];
    for (let i = 0; i < clip.length; i += 1) {
      const file = join(dir, `${String(i).padStart(4, '0')}.png`);
      await writeFile(file, encodePng(clip[i]!));
      files.push(file);
    }
    opts.progress(`fake-ends: ${files.length} frames between the two ends, seed ${opts.seed}`);
    return { files, note: movedOf(c) };
  },
  async poll(job) {
    return { state: 'done', frames: await Promise.all(job.files.map(async (f) => new Uint8Array(await readFile(f)))), notes: [job.note] };
  },
};

export default fakeEnds;
