/** The library surface: the gates as pure functions, the thresholds, and the measuring layer. */
export { check, run, GATE_IDS } from './cli.ts';
export type { CheckOptions, GateId } from './cli.ts';
export { DEFAULTS } from './thresholds.ts';
export type { Thresholds } from './thresholds.ts';
export { gateMedia } from './gates/media.ts';
export { gateCadence, judgeSpans, ptsIrregularities } from './gates/cadence.ts';
export { gateBlackFrozen, blackRuns, frozenRuns } from './gates/black-frozen.ts';
export { gateLoudness } from './gates/loudness.ts';
export { gateSilence } from './gates/silence.ts';
export { gateSeam, diffFrames } from './gates/seam.ts';
export { gateFlicker, flickerWindows, pops, bandSpectrum, lumaDelta } from './gates/flicker.ts';
export { gateSidecar, readSidecar } from './gates/sidecar.ts';
export { formatTable, formatJson, summarize } from './report.ts';
export type { GateResult, Status, VideoSeries, MediaInfo, Loudness, SilenceInterval, FrameDiff } from './types.ts';
