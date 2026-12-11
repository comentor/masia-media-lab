import type { FilmSpec, Layer } from '../types.ts';
import { openVideo, type DrawableImage, type VideoSource } from './video.ts';

/** What the renderer needs from the outside world: pictures by `src`, video frames by `src` and clip time. */
export interface AssetView {
  image(src: string): DrawableImage | null;
  /** The decoded frame of a video layer's clip at `clipS` seconds, or null. */
  videoFrame(src: string, clipS: number): DrawableImage | null;
  /** Sources that failed to load (a placeholder is drawn for them). */
  readonly missing: ReadonlySet<string>;
}

/** Loads a spec's pictures and clips. All network and decode work happens here, never inside `renderAt`. */
export class Assets implements AssetView {
  readonly missing = new Set<string>();
  readonly #images = new Map<string, DrawableImage>();
  readonly #videos = new Map<string, VideoSource>();

  /** `baseUrl`: the URL a relative `src` resolves against (the spec's own URL). */
  constructor(private readonly baseUrl: string) {}

  resolve(src: string): string {
    return new URL(src, this.baseUrl).href;
  }

  /** Load every picture and open every clip the playing scenes use. Failures are recorded, not thrown. */
  async load(spec: Pick<FilmSpec, 'scenes'>): Promise<void> {
    const layers = spec.scenes.filter((s) => !s.parked).flatMap((s) => s.layers);
    const imgs = new Set(layers.filter((l) => l.kind === 'image' && l.src).map((l) => l.src!));
    const vids = new Set(layers.filter((l) => l.kind === 'video' && l.src).map((l) => l.src!));
    await Promise.all([
      ...[...imgs].map((src) => this.#loadImage(src)),
      ...[...vids].map((src) => this.#openVideo(src)),
    ]);
  }

  async #loadImage(src: string): Promise<void> {
    try {
      const res = await fetch(this.resolve(src));
      if (!res.ok) throw new Error(`${res.status}`);
      const bitmap = await createImageBitmap(await res.blob());
      this.#images.set(src, { source: bitmap, width: bitmap.width, height: bitmap.height });
    } catch {
      this.missing.add(src);
    }
  }

  async #openVideo(src: string): Promise<void> {
    try {
      this.#videos.set(src, await openVideo(this.resolve(src)));
    } catch {
      this.missing.add(src);
    }
  }

  image(src: string): DrawableImage | null {
    return this.#images.get(src) ?? null;
  }

  videoFrame(src: string, clipS: number): DrawableImage | null {
    return this.#videos.get(src)?.frame(clipS) ?? null;
  }

  /** Clip length in seconds, when the clip opened. */
  videoDurationS(src: string): number | undefined {
    return this.#videos.get(src)?.durationS;
  }

  /** Decode the frames the next `renderAt` will draw. */
  async prepareVideo(needs: readonly { src: string; clipS: number }[]): Promise<void> {
    await Promise.all(needs.map((n) => this.#videos.get(n.src)?.ensure(n.clipS)));
  }

  dispose(): void {
    for (const v of this.#videos.values()) v.close();
    this.#videos.clear();
    this.#images.clear();
  }
}

export type { DrawableImage, Layer };
