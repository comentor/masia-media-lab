/** @masia-media-lab/sound - the film's sound as files: voice takes, effects made by code, waveform peaks, the track layout. */
export { adapterIds, loadAdapters, NoKeyError, registerAdapter, voiceOf, type AdapterConfig, type SayRequest, type Voice, type VoiceAdapter, type VoiceInfo } from './adapter.ts';
export { decodeWav, durationMs, encodeWav, type Pcm } from './wav.ts';
export { makeSfx, SFX_DEFAULT_MS, SFX_KINDS, type SfxKind, type SfxOptions } from './sfx.ts';
export { defaultPeaksCache, filePeaks, peaksOf, PEAKS_FORMAT, readSound, sha256Of, type FilePeaks, type Peaks } from './peaks.ts';
export { layoutSvg, type LayoutOptions } from './layout.ts';
export { voiceFilm, type MadeTake, type TakesOptions, type TakesResult } from './takes.ts';
export { seededRandom } from './random.ts';
