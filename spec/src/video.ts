/**
 * Retime helpers for video layers. A layer's `video` is either a constant rate (+ optional source offset `inMs`)
 * or piecewise `segments`, each playing a source range at its own rate. Layer time starts at the layer's startMs.
 */
import type { Layer } from './schema.ts';

export type VideoSpec = NonNullable<Layer['video']>;

/** Source-media time (ms) shown `localMs` after the layer starts. Past the last segment the last frame holds. */
export function videoSourceMs(video: VideoSpec, localMs: number): number {
  if (!video.segments || video.segments.length === 0) return (video.inMs ?? 0) + localMs * video.rate;
  let left = localMs;
  for (const seg of video.segments) {
    const len = (seg.toMs - seg.fromMs) / seg.rate;
    if (left < len) return seg.fromMs + left * seg.rate;
    left -= len;
  }
  return video.segments[video.segments.length - 1]!.toMs;
}

/** Layer time (ms) the segments need to play out. undefined for a constant-rate video (depends on the file length). */
export function videoSegmentsPlayMs(video: VideoSpec): number | undefined {
  if (!video.segments || video.segments.length === 0) return undefined;
  return video.segments.reduce((sum, s) => sum + (s.toMs - s.fromMs) / s.rate, 0);
}

/** Fastest rate a video plays at anywhere (for the "too fast" warning). */
export function videoMaxRate(video: VideoSpec): number {
  return video.segments && video.segments.length > 0 ? Math.max(...video.segments.map((s) => s.rate)) : video.rate;
}

/**
 * Split a video at layer time `cutLocalMs` (ms after the layer starts) into the part before and the part after,
 * so that the two halves together play exactly what the whole did. The tail resumes at the source frame the head
 * stopped on (to the millisecond), which is what keeps a split scene continuous.
 */
export function splitVideoAt(video: VideoSpec, cutLocalMs: number): { head: VideoSpec; tail: VideoSpec } {
  if (!video.segments || video.segments.length === 0) {
    const inMs = Math.round((video.inMs ?? 0) + cutLocalMs * video.rate);
    return { head: { ...video }, tail: { rate: video.rate, inMs } };
  }
  const head: VideoSpec['segments'] = [];
  const tail: VideoSpec['segments'] = [];
  let left = cutLocalMs;
  for (const seg of video.segments) {
    const len = (seg.toMs - seg.fromMs) / seg.rate;
    if (left >= len) {
      head!.push({ ...seg });
      left -= len;
    } else if (left <= 0) {
      tail!.push({ ...seg });
    } else {
      const at = Math.round(seg.fromMs + left * seg.rate);
      if (at > seg.fromMs) head!.push({ fromMs: seg.fromMs, toMs: at, rate: seg.rate });
      if (seg.toMs > at) tail!.push({ fromMs: at, toMs: seg.toMs, rate: seg.rate });
      left = 0;
    }
  }
  return {
    head: { rate: video.rate, ...(video.inMs !== undefined ? { inMs: video.inMs } : {}), segments: head },
    tail: { rate: video.rate, segments: tail },
  };
}
