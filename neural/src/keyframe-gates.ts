/**
 * The two checks of the keyframes (KEYFRAMES.md), both the gates' own:
 *
 *   shape   a candidate picture against the pack frame it stands on: the shape gate's correlation of the frame's geometry edges with the
 *           picture's luminance edges (gates/README.md), judged at the bar a pass uses: the lower of 0.65 and the pack's own picture of that
 *           frame, read by the same gate, less 0.1
 *   seam    a segment's end frame against the approved picture it must start or end on: the seam gate's rule for frames that went
 *           through a model (mean |difference| at most 3 levels, at most 1 % of the values more than 32 levels apart). KEYFRAMES.md gives
 *           the numbers the fake reads on a seam that holds and on one moved off it.
 */
import { readFile } from 'node:fs/promises';
import { barFor, decodePng, DEFAULTS, diffFrames, gateSeam, lumaOf, packTruth, readPack, scoreFrame, type GateResult, type PngPixels, type Thresholds } from '@masia-media-lab/gates';
import type { KeyframeShape, SeamNumbers } from './keyframes.ts';
import { frameName, gateView, type ControlPack } from './pack.ts';
import { join } from 'node:path';
import { rgbaOf } from './adapters/fake.ts';

const r4 = (v: number): number => Math.round(v * 10_000) / 10_000;

/**
 * The shape gate on one picture of pack frame `frame`. `viewDir` is where the pack's view for the gate is kept (a pack laid out as the
 * city's is read in place). A picture of another size is an error, not a verdict.
 */
export async function keyframeShape(pack: ControlPack, frame: number, png: Uint8Array, viewDir: string, th: Thresholds = DEFAULTS): Promise<KeyframeShape> {
  const view = await gateView(pack, viewDir);
  const gp = await readPack(view);
  if (!gp.written.includes(frame)) throw new Error(`${pack.dir} has no frame ${frame}`);
  const img = decodePng(png);
  if (img.width !== pack.width || img.height !== pack.height) throw new Error(`the picture is ${img.width}x${img.height}, the pack ${pack.width}x${pack.height}`);
  const truth = await packTruth(gp, frame, th);
  const correlation = scoreFrame(frame, truth, lumaOf(img), th).correlation;
  const own = scoreFrame(frame, truth, lumaOf(decodePng(await readFile(join(view, 'beauty', frameName(frame))))), th).correlation;
  const bar = barFor(own, th);
  return { status: correlation >= bar ? 'PASS' : 'FAIL', correlation: r4(correlation), bar: r4(bar), own: Number.isFinite(own) ? r4(own) : null, reads: pack.reads };
}

/** Packed RGB of a picture, what the seam gate compares. */
function rgbOf(img: PngPixels): Uint8Array {
  const rgba = rgbaOf(img);
  const out = new Uint8Array(rgba.width * rgba.height * 3);
  for (let p = 0; p < rgba.width * rgba.height; p += 1) {
    out[p * 3] = rgba.data[p * 4]!;
    out[p * 3 + 1] = rgba.data[p * 4 + 1]!;
    out[p * 3 + 2] = rgba.data[p * 4 + 2]!;
  }
  return out;
}

/** The seam gate on two pictures (PNG bytes): its numbers, and its answer with the rule in words. Pictures of two sizes fail it. */
export function seamOf(a: Uint8Array, b: Uint8Array, label: string, th: Thresholds = DEFAULTS): { readonly numbers: SeamNumbers; readonly gate: GateResult } {
  const pa = decodePng(a);
  const pb = decodePng(b);
  if (pa.width !== pb.width || pa.height !== pb.height) {
    const gate = gateSeam([{ label, diff: null, sizes: `${pa.width}x${pa.height} and ${pb.width}x${pb.height}` }], th);
    return { numbers: { status: 'FAIL', meanAbs: 255, bigShare: 1, maxAbs: 255 }, gate };
  }
  const diff = diffFrames(rgbOf(pa), rgbOf(pb), pa.width, pa.height, th.seamBigLevels);
  const gate = gateSeam([{ label, diff }], th);
  return { numbers: { status: gate.status === 'PASS' ? 'PASS' : 'FAIL', meanAbs: r4(diff.meanAbs), bigShare: Math.round(diff.bigShare * 1e6) / 1e6, maxAbs: diff.maxAbs }, gate };
}
