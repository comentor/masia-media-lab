import { resolveGeneratorParams } from '@masia-media-lab/spec';
import { cityFlightOf, cityKey, type CityFlight, type CityShot, type CityWorld, type CityWorldLoader } from '../gen/city.ts';
import type { FilmSpec, Layer } from '../types.ts';
import { openVideo, type DrawableImage, type VideoSource } from './video.ts';

/** What the renderer needs from the outside world: pictures by `src`, video frames by `src` and clip time. */
export interface AssetView {
  image(src: string): DrawableImage | null;
  /** The decoded frame of a video layer's clip at `clipS` seconds, or null. */
  videoFrame(src: string, clipS: number): DrawableImage | null;
  /** The prepared flight of a `city` layer with these params, or null (no world was handed in, or it could not be prepared). */
  cityShot?(flight: CityFlight): CityShot | null;
  /** Sources that failed to load (a placeholder is drawn for them). */
  readonly missing: ReadonlySet<string>;
}

/** What `Assets` is told besides where to resolve files. */
export interface AssetsOptions {
  /** Where the 3D world of a `city` layer comes from. Called once, and only for a film that has such a layer. */
  city?: CityWorldLoader;
  /** The frame in surface pixels: a `city` flight is prepared at this size. */
  pixels?: { w: number; h: number };
}

/** What `missing` names, followed by the reason in brackets, when the 3D world of a `city` layer is not available. */
export const CITY_MISSING = 'the 3D world of a city layer';

/** Loads a spec's pictures and clips. All network and decode work happens here, never inside `renderAt`. */
export class Assets implements AssetView {
  readonly missing = new Set<string>();
  readonly #images = new Map<string, DrawableImage>();
  readonly #videos = new Map<string, VideoSource>();
  readonly #shots = new Map<string, CityShot>();

  /** `baseUrl`: the URL a relative `src` resolves against (the spec's own URL). */
  constructor(
    private readonly baseUrl: string,
    private readonly opts: AssetsOptions = {},
  ) {}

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
      this.#prepareCity(layers),
    ]);
  }

  /**
   * Prepare the flight of every `city` layer: fetch the 3D world (once), then build each distinct flight at the frame's size.
   * A world that is not there, or that cannot start here (no WebGL), is recorded as missing and the layers draw the placeholder.
   */
  async #prepareCity(layers: readonly Layer[]): Promise<void> {
    const flights = new Map<string, CityFlight>();
    for (const l of layers) {
      if (l.kind !== 'procedural' || l.generator !== 'city') continue;
      const flight = cityFlightOf(resolveGeneratorParams('city', l.params));
      flights.set(cityKey(flight), flight);
    }
    if (flights.size === 0) return;
    const { city, pixels } = this.opts;
    const why = (e: unknown): string => `${CITY_MISSING} (${e instanceof Error ? e.message : String(e)})`;
    if (!city || !pixels) {
      this.missing.add(why(new Error('none was handed in')));
      return;
    }
    let world: CityWorld;
    try {
      world = await city();
    } catch (e) {
      this.missing.add(why(e));
      return;
    }
    for (const [key, flight] of flights) {
      try {
        this.#shots.set(key, world.shot(flight, pixels.w, pixels.h));
      } catch (e) {
        this.missing.add(why(e));
      }
    }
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

  cityShot(flight: CityFlight): CityShot | null {
    return this.#shots.get(cityKey(flight)) ?? null;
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
    this.#shots.clear();
  }
}

export type { DrawableImage, Layer };
