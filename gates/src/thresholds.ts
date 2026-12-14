/**
 * Every threshold the gates hold a film to, in one place. Each one carries the defect it was made for; the README
 * quotes the same numbers. A command-line flag overrides a value for one run, never silently: the table prints the
 * rule it judged by.
 */

export interface Thresholds {
  // media
  /** The container's length may be this far from `--expect-duration`, seconds. */
  readonly durationTolS: number;
  /** Picture and sound may end this far apart, seconds. */
  readonly avGapS: number;

  // cadence
  /** A frame is a near-duplicate when its YDIF is under this share of its neighbours' median ... */
  readonly dupShare: number;
  /** ... and a spike (the picture stepped further than its neighbours) over this share. */
  readonly spikeShare: number;
  /** Neighbours taken each side for the reference median (the frame itself excluded). */
  readonly neighbours: number;
  /** A reference median under this (8-bit luma) is a still picture: nothing to judge. */
  readonly stillYdif: number;
  /** A span is irregular at this many hitches (near-dups + spikes) per second of the span. */
  readonly hitchesPerSecMax: number;
  /**
   * A frame must also stand out from the picture's own jitter: its deviation from the neighbour median must exceed this
   * many MAD-based sigmas (1.4826 x MAD) of the deviations around it. 0 switches the test off (the strict, plain rule).
   */
  readonly cadenceNoiseK: number;
  /** Half-width of the stretch the jitter is measured over, seconds. */
  readonly cadenceNoiseS: number;
  /** Timestamps further than this share of a frame from the grid count as dropped or doubled. */
  readonly ptsSlack: number;

  // black / frozen
  /** A frame is black when its brightest pixel is at or under this luma (limited-range black is 16). */
  readonly blackYmax: number;
  /** A black run of at least this many seconds fails. */
  readonly blackMinS: number;
  /** A black run that touches the first or last frame is a fade; it may last this long, seconds. */
  readonly blackEdgeS: number;
  /** A frame is a copy of the one before when its YDIF is at or under this. */
  readonly frozenYdif: number;
  /** A single frame between two copies may differ by up to this much and still be part of the freeze (an encoder refreshes its keyframes). */
  readonly frozenBlipYdif: number;
  /** A frozen run of at least this many seconds fails. */
  readonly frozenMinS: number;

  // loudness
  readonly targetLufs: number;
  readonly lufsTolLu: number;
  /** True peak ceiling, dBTP. */
  readonly truePeakMaxDb: number;
  /** Loudness range ceiling, LU. */
  readonly lraMax: number;
  /** Quieter than this over the whole file is silence for a person. */
  readonly silentLufs: number;

  // voice
  /** Under a voice clip the bed must sit at least this many LU below the voice (both as the mix plays them). */
  readonly voiceOverBedLu: number;

  // silence
  /** Below this level is silence, dBFS. */
  readonly silenceDb: number;
  /** A gap in the sound of at least this many seconds fails. */
  readonly silenceMinS: number;
  /** The sound must have begun by this many seconds (no silent opening) ... */
  readonly leadMaxS: number;
  /** ... and may not have been silent for longer than this at the very end. */
  readonly tailMaxS: number;

  // seam
  /** Mean absolute difference allowed between the last frame of the previous scene and the first of this one. */
  readonly seamMeanAbs: number;
  /** A channel value that differs by more than this many levels counts as "big" (codec noise stays far under it). */
  readonly seamBigLevels: number;
  /** Share of channel values that may be big: a small overlay moving over a continuous picture is allowed, a new picture is not. */
  readonly seamBigShare: number;
  /** Largest single per-channel difference allowed. 255 (no bound) on lossy files; 0 with --seam-exact on lossless frames. */
  readonly seamMaxAbs: number;

  // flicker
  /** Window the spectrum is taken over, seconds. */
  readonly flickerWindowS: number;
  /** The band that reads as flicker, Hz: under the low edge is a fade or keyframe pumping, over the high edge is over Nyquist. */
  readonly flickerBandLoHz: number;
  readonly flickerBandHiHz: number;
  /** Largest sustained oscillation of the mean luma in the band, in luma levels (amplitude of the sinusoid). */
  readonly flickerMaxLevels: number;
  /** A peak counts as a tone (a periodic flicker, not a cut's broadband click) when it stands this far above the band's median. */
  readonly flickerPeakRatio: number;
  /** A one-frame pop: the frame's mean luma deviates from BOTH neighbours by more than this, the same way. */
  readonly popLevels: number;

  // sidecar
  /** The sidecar may span the cut's length within this many ms (one frame of the coarsest rendition: 1000/30). */
  readonly sidecarFrameMs: number;
  /** A cue shorter than this is reported (an aligner that clamped a word); it does not fail. */
  readonly tinyCueMs: number;

  // shape (a model's frames against the control pack)
  /** The pack's depth counts as an edge where neighbouring pixels differ by more than this share of the depth. */
  readonly shapeDepthJump: number;
  /** The two edge maps are softened by a box of this radius (three passes) before they are correlated, as a share of the picture's width. */
  readonly shapeSoftFrac: number;
  /** Recall and precision (diagnostics) call a pack edge and an output edge the same one within this, as a share of the width. */
  readonly shapeTolFrac: number;
  /** A luminance step under this many levels is not an output edge, however flat the frame is. */
  readonly shapeMinStep: number;
  /** ... and neither is a gradient under this share of the frame's own 99th-percentile gradient. */
  readonly shapeRelativeStep: number;
  /** Every frame's edge correlation must reach this. */
  readonly shapeCorrMin: number;
  /**
   * When the gate is given the pack's own render read by the same gate (`ShapeInput.own`), a frame must reach the lower of `shapeCorrMin` and its
   * own reading less this. Not used otherwise. A choice, not a derivation: see the shape section of the gates README for what it rests on.
   */
  readonly shapeOwnMargin: number;
  /** The sky diagnostic (never judged): an output pixel where the pack has sky is lit when its luma is above this. */
  readonly shapeSkyLuma: number;
  /** ... and a frame counts as one with a lit sky when more than this share of its sky pixels is lit. */
  readonly shapeSkyShare: number;
}

export const DEFAULTS: Thresholds = Object.freeze({
  // An earlier promo-clip pipeline held a film to its promised length +/- 0.5 s; the cut exporter holds each stream to
  // the frame grid within 0.1 s.
  durationTolS: 0.5,
  avGapS: 0.1,

  // The landing film's cadence meter (2026-11-21): a picture that jolts at least once a second, by a third of its
  // speed or more, reads as judder. YDIF against the 2 frames each side is its witness on a finished mp4.
  dupShare: 0.5,
  spikeShare: 1.5,
  neighbours: 2,
  stillYdif: 0.3,
  hitchesPerSecMax: 1,
  cadenceNoiseK: 3,
  cadenceNoiseS: 0.25,
  ptsSlack: 0.5,

  blackYmax: 40,
  blackMinS: 0.1,
  blackEdgeS: 1,
  frozenYdif: 0.02,
  frozenBlipYdif: 0.5,
  frozenMinS: 3,

  // Web streaming norm. The published English cut measures -13.4 LUFS with a true peak of -1.5 dBTP; the
  // exporter's own gate is a true peak of -1 dBTP on the DELIVERED file (AAC adds ~1 dB of overshoot).
  targetLufs: -14,
  lufsTolLu: 2,
  truePeakMaxDb: -1,
  lraMax: 12,
  silentLufs: -40,

  // A choice, not a measurement: speech over music is commonly mixed 10 LU or more apart, and under that the words
  // compete with the music for a listener on a phone speaker. An unducked bed at the bed's default gain (-14 dB) over a
  // music file mastered at -14 LUFS sits 8 LU under a voice at -20 LUFS, and fails; the default duck (9 dB) clears it.
  voiceOverBedLu: 10,

  silenceDb: -50,
  silenceMinS: 2,
  leadMaxS: 1,
  tailMaxS: 3,

  seamMeanAbs: 3,
  seamBigLevels: 32,
  seamBigShare: 0.01,
  seamMaxAbs: 255,

  flickerWindowS: 2,
  flickerBandLoHz: 3,
  flickerBandHiHz: 30,
  flickerMaxLevels: 1,
  flickerPeakRatio: 6,
  popLevels: 6,

  sidecarFrameMs: 1000 / 30,
  tinyCueMs: 20,

  shapeDepthJump: 0.25,
  shapeSoftFrac: 0.003,
  shapeTolFrac: 0.005,
  shapeMinStep: 4,
  shapeRelativeStep: 0.1,
  shapeCorrMin: 0.65,
  shapeOwnMargin: 0.1,
  shapeSkyLuma: 30,
  shapeSkyShare: 0.1,
});
