/**
 * silence: no hole in the sound, and no silent opening.
 *
 * Intervals come from ffmpeg's `silencedetect` (below `silenceDb` for at least a moment). A film with a bed under its
 * voice has no true silence in it: a gap of `silenceMinS` or more is a missing cue, a dropped stem or a page whose
 * voice is shorter than its picture (one language of the film held 9.2 s of silence between two pages that way).
 * The sound must also have begun by `leadMaxS`: the bed plays from the first frame.
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { clock, round } from '../stats.ts';
import type { GateResult, SilenceInterval } from '../types.ts';

/**
 * The shortest quiet stretch `silencedetect` has to report for every rule below to see what it judges. The opening is
 * judged against `leadMaxS`, which is shorter than the `silenceMinS` a gap needs: asked for 2 s and no less, the filter
 * would never report a 1.5 s silent opening and the rule could not fail.
 */
export function detectMinS(th: Thresholds = DEFAULTS): number {
  return Math.max(0.01, Math.min(th.leadMaxS, th.silenceMinS));
}

export function gateSilence(intervals: readonly SilenceInterval[] | null, audioDurationS: number | null, th: Thresholds = DEFAULTS): GateResult {
  const rule =
    `no gap of ${th.silenceMinS} s or more below ${th.silenceDb} dBFS; the sound has begun by ${th.leadMaxS} s; ` +
    `at most ${th.tailMaxS} s of silence at the very end`;
  // not measured, or measured against a length nobody knows: the end of the sound cannot be judged, so the sound is not judged fine
  if (!intervals) return { id: 'silence', status: 'FAIL', measured: 'the sound could not be measured', rule, detail: ['no quiet stretches were measured for the sound'], data: {} };
  if (audioDurationS === null) {
    return { id: 'silence', status: 'FAIL', measured: 'the length of the sound is unknown', rule, detail: ['neither the file nor the decoded sound gave a length, so a silent ending cannot be told from a gap'], data: {} };
  }

  const problems: string[] = [];
  let longest = 0;
  for (const s of intervals) {
    const length = s.endS - s.startS;
    longest = Math.max(longest, length);
    const atStart = s.startS <= 0.01;
    const atEnd = s.endS >= audioDurationS - 0.01;
    if (atStart && length > th.leadMaxS + 1e-9) problems.push(`silent opening: 0:00.0 - ${clock(s.endS)} (${round(length, 2)} s)`);
    else if (atEnd && !atStart && length > th.tailMaxS + 1e-9) problems.push(`silent ending: ${clock(s.startS)} - ${clock(s.endS)} (${round(length, 2)} s)`);
    else if (!atStart && !atEnd && length >= th.silenceMinS - 1e-9) problems.push(`gap ${clock(s.startS)} - ${clock(s.endS)} (${round(length, 2)} s)`);
    else if (atStart && atEnd && length >= th.silenceMinS - 1e-9) problems.push(`the whole sound is silence (${round(length, 2)} s)`);
  }

  return {
    id: 'silence',
    status: problems.length === 0 ? 'PASS' : 'FAIL',
    measured: `${intervals.length} quiet stretches below ${th.silenceDb} dBFS, longest ${round(longest, 2)} s`,
    rule,
    detail: problems,
    data: { quietStretches: intervals.length, longestS: round(longest, 3), failures: problems.length },
  };
}
