import { videoSourceMs } from '@masia-media-lab/spec';
import type { VideoRetime } from '../types.ts';

/**
 * Video retime. The spec says what a layer's `video` means: a constant `rate` from the source offset `inMs`, or
 * piecewise `segments`, each a SOURCE range (fromMs..toMs) played at its own rate, one after another from the layer's
 * start; past the last segment the last frame holds (`videoSourceMs`, spec/src/video.ts). A layer with no `video`
 * plays its clip from the start at real time.
 *
 * Returns the instant of the clip (ms from its first frame) shown `layerMs` after the layer started.
 */
export function clipTimeMs(video: VideoRetime | undefined, layerMs: number): number {
  const t = Math.max(0, layerMs);
  return video ? videoSourceMs(video, t) : t;
}

/** Instantaneous playback speed at `layerMs` (for HUDs and cadence checks); the last segment's rate holds after it. */
export function clipRateAt(video: VideoRetime | undefined, layerMs: number): number {
  if (!video) return 1;
  const segs = video.segments;
  if (!segs || segs.length === 0) return video.rate;
  let left = Math.max(0, layerMs);
  for (const s of segs) {
    const len = (s.toMs - s.fromMs) / s.rate;
    if (left < len) return s.rate;
    left -= len;
  }
  return segs[segs.length - 1]!.rate;
}
