/**
 * loudness: the sound is there, at the level of the master, and no peak goes past the ceiling.
 *
 * EBU R128 integrated loudness (LUFS) and true peak (dBTP) of the whole file, as ffmpeg's `ebur128` measures them.
 * True peak, not sample peak: the film's mix had ~40 transients a pass at full scale, and the AAC encode adds about
 * 1 dB of overshoot of its own, so a limiter ceiling of -1 dBFS left the delivered file at -0.5 dBTP. The ceiling is
 * judged on the delivered file, never on the mix.
 *
 * Another defect it exists for: a bed mastered 11.7 LU under the voice after the voice was re-mastered (-28.4 LUFS
 * against -16.7). No error anywhere, and no way to see it in a waveform; one number gives it away.
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { level, round } from '../stats.ts';
import type { GateResult, Loudness } from '../types.ts';

export interface LoudnessOptions {
  readonly targetLufs?: number;
  readonly toleranceLu?: number;
  readonly truePeakMaxDb?: number;
  readonly lraMax?: number;
}

export function gateLoudness(l: Loudness | null, opts: LoudnessOptions = {}, th: Thresholds = DEFAULTS): GateResult {
  const target = opts.targetLufs ?? th.targetLufs;
  const tol = opts.toleranceLu ?? th.lufsTolLu;
  const ceiling = opts.truePeakMaxDb ?? th.truePeakMaxDb;
  const lraMax = opts.lraMax ?? th.lraMax;
  const rule = `integrated ${target} +/- ${tol} LUFS, true peak at or under ${ceiling} dBTP, loudness range at or under ${lraMax} LU, not silence (over ${th.silentLufs} LUFS)`;

  // a film that has sound and was given no loudness was not measured, and a gate that was not able to measure does not pass or skip
  // (a file with no sound at all is skipped by the caller, which knows there is none)
  if (!l) return { id: 'loudness', status: 'FAIL', measured: 'the sound could not be measured', rule, detail: ['no loudness was measured for the sound'], data: {} };
  // the pass ran and printed no summary: a film that has sound and no verdict on it is not a film that passed
  if (Number.isNaN(l.integrated)) {
    return { id: 'loudness', status: 'FAIL', measured: 'the sound could not be measured', rule, detail: ['ffmpeg printed no EBU R128 summary for the sound'], data: {} };
  }

  const problems: string[] = [];
  const silent = !Number.isFinite(l.integrated) || l.integrated < th.silentLufs;
  if (silent) problems.push(`the sound is silence (${level(l.integrated)} LUFS)`);
  else if (Math.abs(l.integrated - target) > tol + 1e-9) problems.push(`${level(l.integrated)} LUFS is ${round(Math.abs(l.integrated - target), 1)} LU from the target ${target}`);
  // digital silence prints -inf for the peak (and may for the range): that is a reading, and the silence is already named above.
  // Anywhere else a peak or a range that is not a number was not measured, and a number that was not measured is not inside the bar.
  // +inf is a peak with no end: over the ceiling, not unmeasured.
  if (Number.isNaN(l.truePeak) || (l.truePeak === Number.NEGATIVE_INFINITY && !silent)) problems.push('true peak was not measured');
  else if (l.truePeak > ceiling + 1e-9) problems.push(`true peak ${level(l.truePeak)} dBTP is over the ${ceiling} ceiling`);
  if (Number.isNaN(l.range) || (!Number.isFinite(l.range) && !silent)) problems.push('loudness range was not measured');
  else if (l.range > lraMax + 1e-9) problems.push(`loudness range ${level(l.range)} LU is over ${lraMax}`);

  return {
    id: 'loudness',
    status: problems.length === 0 ? 'PASS' : 'FAIL',
    measured: `${level(l.integrated)} LUFS integrated, true peak ${level(l.truePeak)} dBTP, range ${level(l.range)} LU`,
    rule,
    detail: problems,
    data: { integratedLufs: round(l.integrated, 2), truePeakDb: round(l.truePeak, 2), rangeLu: round(l.range, 2), targetLufs: target },
  };
}
