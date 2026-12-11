import type { VideoRetime } from '../types.ts';

/**
 * Video retime: the instant of the CLIP (ms, from its first frame) shown `layerMs` after the layer started.
 *
 * `video.rate` is the constant speed (1 = real time). `segments` override it piecewise: each is a stretch of the
 * LAYER's own clock (fromMs..toMs after the layer started) with its own rate; outside every segment `video.rate`
 * applies. Clip time is the integral of the rate, so it is continuous across segment edges. Overlapping segments: the
 * earlier one (by fromMs) wins on the overlap.
 */
export function clipTimeMs(video: VideoRetime | undefined, layerMs: number): number {
  const rate = video?.rate ?? 1;
  const segs = (video?.segments ?? []).filter((s) => s.toMs > s.fromMs).sort((a, b) => a.fromMs - b.fromMs);
  if (layerMs <= 0) return layerMs * rate;
  if (segs.length === 0) return layerMs * rate;
  let clip = 0;
  let at = 0;
  for (const s of segs) {
    const from = Math.max(s.fromMs, at); // an earlier segment already covered the overlap
    if (from >= layerMs) break;
    if (from > at) clip += (from - at) * rate; // gap before the segment
    const to = Math.min(s.toMs, layerMs);
    if (to > from) clip += (to - from) * s.rate;
    at = Math.max(at, to);
    if (at >= layerMs) return clip;
  }
  return clip + (layerMs - at) * rate;
}

/** The instantaneous speed at `layerMs` (for cadence checks and HUDs). */
export function clipRateAt(video: VideoRetime | undefined, layerMs: number): number {
  const seg = (video?.segments ?? []).find((s) => layerMs >= s.fromMs && layerMs < s.toMs);
  return seg?.rate ?? video?.rate ?? 1;
}
