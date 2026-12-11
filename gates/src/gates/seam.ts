/**
 * seam: where one scene hands over to the next, the next one starts on the picture the last one ended on.
 *
 * Scenes 8 to 11 of the film were made by three different engines (a 2D comic harness, a page of 3D tetrahedra, a
 * flight) and each starts on the last frame of the one before: scene 11's frame 0 must equal scene 10's last frame,
 * max channel difference 0 on the lossless frames; scene 10's frame 0 must equal scene 9's. A seam that is off by one
 * frame of motion shows as a pop at the cut; one that is off by a different render of the same set shows as a jump.
 *
 * Two modes, because the input differs:
 *
 * - Lossless frames (the scene files themselves): `--seam-exact` demands difference 0 everywhere.
 * - A lossy mp4 (the delivered film, where a cut is judged inside one file): two encodes of one picture differ by codec
 *   noise, and a small overlay or glow that moves between the two frames can swing a few pixels by 200 levels without
 *   the cut being a jump (the published film's page 9 to 10 cut has a max of 195 and a mean of 1.9 and is continuous
 *   to the eye). So the default judges what a jump looks like: the mean difference, and the SHARE of values that
 *   differ by more than 32 levels. A different picture scores tens of levels of mean and most of its values big.
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { round } from '../stats.ts';
import type { FrameDiff, GateResult } from '../types.ts';

/** Compares two packed RGB24 frames of one size. Pure. `bigLevels` is the difference that counts as "big". */
export function diffFrames(a: Uint8Array, b: Uint8Array, width: number, height: number, bigLevels: number = DEFAULTS.seamBigLevels): FrameDiff {
  const n = width * height * 3;
  if (a.length < n || b.length < n) throw new Error(`frames hold ${a.length} and ${b.length} bytes, ${width}x${height} RGB needs ${n}`);
  let maxAbs = 0;
  let sum = 0;
  let changed = 0;
  let big = 0;
  for (let i = 0; i < n; i += 1) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > 0) {
      changed += 1;
      sum += d;
      if (d > maxAbs) maxAbs = d;
      if (d > bigLevels) big += 1;
    }
  }
  return { width, height, maxAbs, meanAbs: sum / n, changedShare: changed / n, bigShare: big / n };
}

export interface SeamInput {
  /** What is being joined, for the table: `prev.mp4 -> film.mp4`, `page 10 -> page 11`. */
  readonly label: string;
  /** null when the two pictures are not the same size (the seam cannot be a seam). */
  readonly diff: FrameDiff | null;
  readonly sizes?: string;
}

export function gateSeam(seams: readonly SeamInput[], th: Thresholds = DEFAULTS): GateResult {
  const exact = th.seamMaxAbs === 0;
  const rule = exact
    ? 'the first frame equals the last frame before it: every channel value identical (--seam-exact, for lossless frames)'
    : `the first frame continues the last frame before it: mean channel difference <= ${th.seamMeanAbs} and at most ${round(th.seamBigShare * 100, 1)} % of values differ by more than ${th.seamBigLevels} levels` +
      (th.seamMaxAbs < 255 ? `, no value by more than ${th.seamMaxAbs}` : '');
  if (seams.length === 0) return { id: 'seam', status: 'SKIP', measured: 'no previous scene given (--prev) and no cut named (--seams)', rule, detail: [], data: {} };

  const detail: string[] = [];
  let failed = 0;
  let worstMax = 0;
  let worstMean = 0;
  let worstBig = 0;
  for (const s of seams) {
    if (!s.diff) {
      failed += 1;
      detail.push(`${s.label}: the pictures are different sizes (${s.sizes ?? 'unknown'})`);
      continue;
    }
    worstMax = Math.max(worstMax, s.diff.maxAbs);
    worstMean = Math.max(worstMean, s.diff.meanAbs);
    worstBig = Math.max(worstBig, s.diff.bigShare);
    const bad = s.diff.maxAbs > th.seamMaxAbs || s.diff.meanAbs > th.seamMeanAbs + 1e-9 || s.diff.bigShare > th.seamBigShare + 1e-12;
    if (bad) failed += 1;
    detail.push(
      `${s.label}: mean ${round(s.diff.meanAbs, 3)}, ${round(s.diff.bigShare * 100, 3)} % of values differ by more than ${th.seamBigLevels}, max ${s.diff.maxAbs}, ${round(s.diff.changedShare * 100, 1)} % differ at all${bad ? ' - JUMP' : ''}`,
    );
  }

  return {
    id: 'seam',
    status: failed === 0 ? 'PASS' : 'FAIL',
    measured: `${seams.length} seam${seams.length === 1 ? '' : 's'}; worst mean |diff| ${round(worstMean, 3)}, worst big share ${round(worstBig * 100, 3)} %, worst max ${worstMax}`,
    rule,
    detail,
    data: { seams: seams.length, failed, worstMaxAbs: worstMax, worstMeanAbs: round(worstMean, 3), worstBigShare: round(worstBig, 6) },
  };
}
