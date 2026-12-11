/**
 * seam: where one scene hands over to the next, the next one starts on the picture the last one ended on.
 *
 * Scenes 8 to 11 of the film were made by three different engines (a 2D comic harness, a page of 3D tetrahedra, a
 * flight) and each starts on the last frame of the one before: scene 11's frame 0 must equal scene 10's last frame,
 * max channel difference 0 on the lossless frames; scene 10's frame 0 must equal scene 9's. A seam that is off by one
 * frame of motion shows as a pop at the cut; one that is off by a different render of the same set shows as a jump.
 *
 * Measured on lossy files a difference of 0 is out of reach: two encodes of one picture differ by codec noise. So the
 * gate judges the maximum AND the mean of the channel difference against tolerances set above that noise and far
 * under a different picture (a seam jump scores tens of levels of mean difference).
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { round } from '../stats.ts';
import type { FrameDiff, GateResult } from '../types.ts';

/** Compares two packed RGB24 frames of one size. Pure. */
export function diffFrames(a: Uint8Array, b: Uint8Array, width: number, height: number): FrameDiff {
  const n = width * height * 3;
  if (a.length < n || b.length < n) throw new Error(`frames hold ${a.length} and ${b.length} bytes, ${width}x${height} RGB needs ${n}`);
  let maxAbs = 0;
  let sum = 0;
  let changed = 0;
  for (let i = 0; i < n; i += 1) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > 0) {
      changed += 1;
      sum += d;
      if (d > maxAbs) maxAbs = d;
    }
  }
  return { width, height, maxAbs, meanAbs: sum / n, changedShare: changed / n };
}

export interface SeamInput {
  /** What is being joined, for the table: `prev.mp4 -> film.mp4`, `page 10 -> page 11`. */
  readonly label: string;
  /** null when the two pictures are not the same size (the seam cannot be a seam). */
  readonly diff: FrameDiff | null;
  readonly sizes?: string;
}

export function gateSeam(seams: readonly SeamInput[], th: Thresholds = DEFAULTS): GateResult {
  const rule = `the first frame equals the last frame before it: max channel difference <= ${th.seamMaxAbs}, mean <= ${th.seamMeanAbs} (0 on lossless frames; two encodes of one picture differ by codec noise)`;
  if (seams.length === 0) return { id: 'seam', status: 'SKIP', measured: 'no previous scene given (--prev) and no cut named (--seams)', rule, detail: [], data: {} };

  const detail: string[] = [];
  let failed = 0;
  let worstMax = 0;
  let worstMean = 0;
  for (const s of seams) {
    if (!s.diff) {
      failed += 1;
      detail.push(`${s.label}: the pictures are different sizes (${s.sizes ?? 'unknown'})`);
      continue;
    }
    worstMax = Math.max(worstMax, s.diff.maxAbs);
    worstMean = Math.max(worstMean, s.diff.meanAbs);
    const bad = s.diff.maxAbs > th.seamMaxAbs || s.diff.meanAbs > th.seamMeanAbs + 1e-9;
    if (bad) failed += 1;
    detail.push(`${s.label}: max ${s.diff.maxAbs}, mean ${round(s.diff.meanAbs, 3)}, ${round(s.diff.changedShare * 100, 1)} % of values differ${bad ? ' - JUMP' : ''}`);
  }

  return {
    id: 'seam',
    status: failed === 0 ? 'PASS' : 'FAIL',
    measured: `${seams.length} seam${seams.length === 1 ? '' : 's'}; worst max |diff| ${worstMax}, worst mean ${round(worstMean, 3)}`,
    rule,
    detail,
    data: { seams: seams.length, failed, worstMaxAbs: worstMax, worstMeanAbs: round(worstMean, 3) },
  };
}
