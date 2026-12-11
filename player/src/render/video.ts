/**
 * Frame-accurate video through WebCodecs, demuxed by MediaBunny. Why not an HTML video element: a `currentTime` seek
 * lands on the nearest decodable frame, resolves asynchronously, and differs between browsers and codecs; an export has
 * to ask for the frame at an exact instant and get exactly that frame, every time. MediaBunny returns "the last frame
 * (in presentation order) whose start is <= the timestamp", which is the rule the cadence predictor assumes.
 *
 * Frames are fetched by `ensure(t)` (async, outside `renderAt`) and read back by `frame(t)` (sync, a cache lookup), so
 * drawing a frame never waits on the decoder.
 */
export interface DrawableImage {
  source: CanvasImageSource;
  width: number;
  height: number;
}

export interface VideoSource {
  readonly durationS: number;
  readonly width: number;
  readonly height: number;
  /** Make the frame under clip time `tS` available to `frame`. */
  ensure(tS: number): Promise<void>;
  /** The decoded frame under `tS`, or null when `ensure` has not run for it. */
  frame(tS: number): DrawableImage | null;
  close(): void;
}

interface Cached {
  ts: number;
  end: number;
  image: DrawableImage;
}

const CACHE_FRAMES = 6;
const EDGE_EPS_S = 1e-6;

export async function openVideo(url: string): Promise<VideoSource> {
  const mb = await import('mediabunny');
  const input = new mb.Input({ source: new mb.UrlSource(url), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error(`${url}: no video track`);
  if (!(await track.canDecode())) throw new Error(`${url}: this browser cannot decode the video codec`);
  const [width, height, durationS, firstTs] = await Promise.all([
    track.getDisplayWidth(),
    track.getDisplayHeight(),
    track.computeDuration(),
    track.getFirstTimestamp(),
  ]);
  const sink = new mb.CanvasSink(track, { width, height, fit: 'fill' });
  const cache: Cached[] = [];
  const covering = (tS: number): Cached | undefined => cache.find((c) => tS >= c.ts - EDGE_EPS_S && tS < c.end - EDGE_EPS_S);

  return {
    durationS,
    width,
    height,
    async ensure(tS) {
      const t = Math.max(tS, firstTs);
      if (covering(t)) return;
      const wrapped = await sink.getCanvas(t);
      if (!wrapped) return;
      cache.push({ ts: wrapped.timestamp, end: wrapped.timestamp + wrapped.duration, image: { source: wrapped.canvas, width, height } });
      while (cache.length > CACHE_FRAMES) cache.shift();
    },
    frame(tS) {
      const t = Math.max(tS, firstTs);
      // past the last frame the last one stands
      const hit = covering(t) ?? (t >= durationS - EDGE_EPS_S ? cache[cache.length - 1] : undefined);
      return hit?.image ?? null;
    },
    close() {
      input.dispose();
      cache.length = 0;
    },
  };
}
