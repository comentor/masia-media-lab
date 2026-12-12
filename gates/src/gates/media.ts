/**
 * media: is the file the film that was promised: its length, its frame rate, its size, and sound that lasts as long
 * as the picture.
 *
 * The frame rate is judged twice. The container says what it intends (`avg_frame_rate`); the decoded frames say what
 * the file does: frames x (1 / fps) must land on the picture's own length, or the file is variable-rate or lost
 * frames on the way (a 60 fps film that is really 59.2 fps is a judder nobody sees in a table of durations).
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { round } from '../stats.ts';
import type { GateResult, MediaInfo } from '../types.ts';

export interface MediaExpect {
  readonly fps?: number;
  readonly durationS?: number;
  readonly width?: number;
  readonly height?: number;
  /** The film must carry sound (default true). */
  readonly soundRequired?: boolean;
}

export interface MediaMeasured {
  readonly info: MediaInfo;
  /** Frames decoded, and where the last one is shown; null when the picture was not decoded. */
  readonly decoded: { readonly frames: number; readonly lastPtsS: number } | null;
}

export function gateMedia(m: MediaMeasured, expect: MediaExpect = {}, th: Thresholds = DEFAULTS): GateResult {
  const { info } = m;
  const v = info.video;
  const problems: string[] = [];
  const notes: string[] = [];
  const data: Record<string, number | string | boolean | null> = {};

  if (!v) {
    return {
      id: 'media',
      status: 'FAIL',
      measured: 'no video stream',
      rule: 'the file has a picture',
      detail: [],
      data: { video: false },
    };
  }

  const duration = info.durationS ?? v.durationS;
  data.width = v.width;
  data.height = v.height;
  data.fps = v.fps === null ? null : round(v.fps, 3);
  data.durationS = duration === null ? null : round(duration, 3);

  // size
  if (expect.width !== undefined && expect.height !== undefined && (v.width !== expect.width || v.height !== expect.height)) {
    problems.push(`size ${v.width}x${v.height}, expected ${expect.width}x${expect.height}`);
  }

  // frame rate: intended, then actual
  if (v.fps === null) problems.push('the container does not say its frame rate');
  else if (expect.fps !== undefined && Math.abs(v.fps - expect.fps) > 0.01) problems.push(`${round(v.fps, 3)} fps, expected ${expect.fps}`);

  if (m.decoded && v.fps !== null) {
    const frames = m.decoded.frames;
    // A constant-rate file shows `frames` frames in frames / fps seconds; the last frame starts one frame before the end.
    const implied = (frames - 1) / v.fps;
    const drift = Math.abs(m.decoded.lastPtsS - implied);
    data.frames = frames;
    data.rateDriftS = round(drift, 3);
    // NaN compares false with everything: a last frame with no time would pass the drift test below
    if (!Number.isFinite(m.decoded.lastPtsS)) problems.push('the last frame has no presentation time');
    else if (frames < 2) problems.push(`${frames} frame${frames === 1 ? '' : 's'} decoded: a film has at least two, and one frame cannot show a rate`);
    else if (drift > 1.5 / v.fps) problems.push(`${frames} frames at ${round(v.fps, 3)} fps end at ${round(implied, 3)} s but the last one is shown at ${round(m.decoded.lastPtsS, 3)} s (variable rate or lost frames)`);
  }

  // length
  if (duration === null) problems.push('the container does not say its length');
  else if (expect.durationS !== undefined) {
    const off = Math.abs(duration - expect.durationS);
    data.durationOffS = round(off, 3);
    if (off > th.durationTolS + 1e-9) problems.push(`${round(duration, 3)} s, expected ${expect.durationS} s (off by ${round(off, 3)} s)`);
  }

  // sound
  const a = info.audio;
  if (!a) {
    if (expect.soundRequired !== false) problems.push('no audio stream');
    else notes.push('no audio stream (sound optional)');
  } else if (a.durationS !== null && v.durationS !== null) {
    const gap = Math.abs(a.durationS - v.durationS);
    data.avGapS = round(gap, 3);
    if (gap > th.avGapS + 1e-9) problems.push(`sound ${round(a.durationS, 3)} s, picture ${round(v.durationS, 3)} s (gap ${round(gap, 3)} s)`);
  }

  const parts = [
    `${v.width}x${v.height}`,
    v.fps === null ? 'fps n/a' : `${round(v.fps, 3)} fps`,
    duration === null ? 'length n/a' : `${round(duration, 3)} s`,
    ...(m.decoded ? [`${m.decoded.frames} frames`] : []),
    a ? `${a.codec} ${a.sampleRate ?? '?'} Hz` : 'no sound',
  ];
  const expected = [
    expect.width !== undefined && expect.height !== undefined ? `${expect.width}x${expect.height}` : null,
    expect.fps !== undefined ? `${expect.fps} fps` : null,
    expect.durationS !== undefined ? `${expect.durationS} s +/- ${th.durationTolS}` : null,
  ].filter((x): x is string => x !== null);

  return {
    id: 'media',
    status: problems.length === 0 ? 'PASS' : 'FAIL',
    measured: parts.join(', '),
    rule:
      `length, rate and size as promised${expected.length ? ` (${expected.join(', ')})` : ' (no expectation given: internal consistency only)'}; ` +
      `decoded frames agree with the rate; sound ends within ${th.avGapS} s of the picture`,
    detail: [...problems, ...notes],
    data,
  };
}
