/**
 * The vocabulary every gate speaks.
 *
 * A gate is a pure function: measured numbers in, one GateResult out. Nothing in `src/gates/` touches a file or a
 * process; `src/ffmpeg.ts` is the only layer that runs ffmpeg and turns its text into the series the gates read.
 *
 * Three statuses, and only one of them is green:
 *   PASS  measured, and inside the threshold
 *   FAIL  measured, and outside it (or the thing that must exist is missing, or it could not be read)
 *   SKIP  could not be measured here (no sidecar given, no previous scene, no audio and sound is optional).
 *         A SKIP is printed, never counted as a pass; `--strict` turns it into a failure.
 */
export type Status = 'PASS' | 'FAIL' | 'SKIP';

/** What a gate's `data` may hold: anything JSON can carry. */
export type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

export interface GateResult {
  /** Short stable id: `media`, `cadence`, `black-frozen`, `loudness`, `silence`, `seam`, `flicker`, `sidecar`. */
  readonly id: string;
  readonly status: Status;
  /** One line with the numbers that were measured. */
  readonly measured: string;
  /** The threshold, in words, with its numbers. */
  readonly rule: string;
  /** Particulars: where the defect is (a second, a page, a frame), one line each. Printed under any status. */
  readonly detail: readonly string[];
  /** The same numbers for `--json`. */
  readonly data: Readonly<Record<string, Json>>;
}

/**
 * Per-frame luma statistics of the decoded picture, one entry per frame, in presentation order.
 * They are the output of ffmpeg's `signalstats` filter (YAVG, YMAX, YDIF are 8-bit luma levels, 0..255).
 */
export interface VideoSeries {
  /** Presentation time of each frame, seconds. */
  readonly t: readonly number[];
  /** Mean luma of the frame. */
  readonly yavg: readonly number[];
  /** Brightest luma in the frame. */
  readonly ymax: readonly number[];
  /** Mean absolute luma difference to the previous frame (frame 0 has none: 0). */
  readonly ydif: readonly number[];
}

/** What ffprobe says about a file. */
export interface MediaInfo {
  readonly durationS: number | null;
  readonly sizeBytes: number | null;
  readonly video: {
    readonly codec: string;
    readonly width: number;
    readonly height: number;
    /** avg_frame_rate as a number; null when the container does not say. */
    readonly fps: number | null;
    readonly durationS: number | null;
    /** Packets the container holds for the video stream (= frames for an mp4); null when not counted. */
    readonly packets: number | null;
  } | null;
  readonly audio: {
    readonly codec: string;
    readonly sampleRate: number | null;
    readonly channels: number | null;
    readonly durationS: number | null;
  } | null;
  readonly subtitleStreams: number;
}

/** BS.1770 / EBU R128 summary of the sound. */
export interface Loudness {
  /** Integrated loudness, LUFS. -Infinity for digital silence. */
  readonly integrated: number;
  /** Loudness range, LU. */
  readonly range: number;
  /** True peak, dBTP. -Infinity for digital silence. */
  readonly truePeak: number;
}

/** A stretch of the sound that ffmpeg's `silencedetect` found below the noise floor. */
export interface SilenceInterval {
  readonly startS: number;
  readonly endS: number;
}

/** Two decoded pictures compared pixel by pixel. */
export interface FrameDiff {
  readonly width: number;
  readonly height: number;
  /** Largest absolute difference of any colour channel, 0..255. */
  readonly maxAbs: number;
  /** Mean absolute difference over all channels, 0..255. */
  readonly meanAbs: number;
  /** Share of channel values that differ at all. */
  readonly changedShare: number;
  /** Share of channel values that differ by more than the "big" level (default 32): a different picture, not codec noise. */
  readonly bigShare: number;
}
