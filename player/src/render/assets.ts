import { resolveGeneratorParams } from '@masia-media-lab/spec';
import { cityFlightOf, cityKey, type CityFlight, type CityShot, type CityWorld, type CityWorldLoader } from '../gen/city.ts';
import { engineKey, engineParamsOf, isEngineId, type EngineId, type EngineInput, type EngineLoader, type EngineLoaders, type EngineShot, type EngineWorld } from '../gen/engine.ts';
import { flightKeysOfArtifact } from '../engines/load.ts';
import type { FilmSpec, Layer } from '../types.ts';
import { openVideo, type DrawableImage, type VideoSource } from './video.ts';

/** What the renderer needs from the outside world: pictures by `src`, video frames by `src` and clip time. */
export interface AssetView {
  image(src: string): DrawableImage | null;
  /** The decoded frame of a video layer's clip at `clipS` seconds, or null. */
  videoFrame(src: string, clipS: number): DrawableImage | null;
  /** The prepared flight of a `city` layer with these params, or null (no world was handed in, or it could not be prepared). */
  cityShot?(flight: CityFlight): CityShot | null;
  /** The prepared shot of a scene-engine layer by its key (`engineKey`), or null (its engine was not handed in, or could not prepare it). */
  engineShot?(key: string): EngineShot | null;
  /** Sources that failed to load (a placeholder is drawn for them). */
  readonly missing: ReadonlySet<string>;
}

/** What `Assets` is told besides where to resolve files. */
export interface AssetsOptions {
  /** Where the 3D world of a `city` layer comes from. Called once, and only for a film that has such a layer. */
  city?: CityWorldLoader;
  /** Where each scene engine comes from (`ENGINE_LOADERS` in `../engines.ts` loads the five packages). Each is called once, and only for a film that has its layer. */
  engines?: EngineLoaders;
  /** The frame in surface pixels: a `city` flight and an engine layer are prepared at this size. */
  pixels?: { w: number; h: number };
  /** The language the film plays in, handed to every engine layer (`EngineInput.lang`). */
  lang?: string;
}

/** What `missing` names, followed by the reason in brackets, when the 3D world of a `city` layer is not available. */
export const CITY_MISSING = 'the 3D world of a city layer';

/** What `missing` names, followed by the engine id and the reason in brackets, when a scene engine could not draw a layer. */
export const ENGINE_MISSING = 'the scene engine';

/**
 * Prepared engine shots, per loader (so a fresh loader in a test starts empty) and by layer key, frame size and spec URL. An editor
 * makes a new player for every version of the film; a layer the edit did not touch keeps its shot instead of being built again.
 * The oldest shots are let go once there are more than `SHOTS_KEPT` of one engine.
 */
const SHOTS_KEPT = 24;
const shotCache = new WeakMap<EngineLoader, Map<string, Promise<EngineShot>>>();
const worldCache = new WeakMap<EngineLoader, Promise<EngineWorld>>();

function cachedShot(loader: EngineLoader, key: string, make: (world: EngineWorld) => Promise<EngineShot>): Promise<EngineShot> {
  let shots = shotCache.get(loader);
  if (!shots) shotCache.set(loader, (shots = new Map()));
  const kept = shots.get(key);
  if (kept) return kept;
  let world = worldCache.get(loader);
  if (!world) {
    world = loader();
    worldCache.set(loader, world);
    world.catch(() => worldCache.delete(loader));
  }
  const made = world.then(make);
  shots.set(key, made);
  made.catch(() => shots.delete(key));
  while (shots.size > SHOTS_KEPT) {
    const [oldest, gone] = shots.entries().next().value as [string, Promise<EngineShot>];
    shots.delete(oldest);
    gone.then((s) => s.dispose?.(), () => undefined);
  }
  return made;
}

/** Loads a spec's pictures and clips. All network and decode work happens here, never inside `renderAt`. */
export class Assets implements AssetView {
  readonly missing = new Set<string>();
  readonly #images = new Map<string, DrawableImage>();
  readonly #videos = new Map<string, VideoSource>();
  readonly #shots = new Map<string, CityShot>();
  readonly #engineShots = new Map<string, EngineShot>();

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
    const played = spec.scenes.filter((s) => !s.parked);
    const layers = played.flatMap((s) => s.layers);
    const imgs = new Set([...layers.filter((l) => l.kind === 'image' && l.src).map((l) => l.src!), ...layers.flatMap((l) => (l.mask?.src ? [l.mask.src] : []))]);
    const vids = new Set(layers.filter((l) => l.kind === 'video' && l.src).map((l) => l.src!));
    await Promise.all([
      ...[...imgs].map((src) => this.#loadImage(src)),
      ...[...vids].map((src) => this.#openVideo(src)),
      this.#prepareCity(played),
      this.#prepareEngines(played),
    ]);
  }

  /**
   * Prepare every scene-engine layer: fetch each engine (once), then build each distinct layer at the frame's size with its scene's
   * artifacts. An engine that is not there, or that cannot draw the layer here, is recorded as missing; its layers draw nothing.
   */
  async #prepareEngines(scenes: Pick<FilmSpec, 'scenes'>['scenes']): Promise<void> {
    const wanted = new Map<string, { id: EngineId; input: EngineInput }>();
    const { engines, pixels, lang } = this.opts;
    for (const scene of scenes) {
      for (const l of scene.layers) {
        if (l.kind !== 'procedural' || !isEngineId(l.generator)) continue;
        const artifacts = scene.artifacts ?? [];
        const params = engineParamsOf(l.params);
        const key = engineKey(l.generator, params, artifacts);
        if (wanted.has(key)) continue;
        wanted.set(key, { id: l.generator, input: { params, artifacts, url: (src) => this.resolve(src), ...(lang !== undefined ? { lang } : {}), width: pixels?.w ?? 0, height: pixels?.h ?? 0 } });
      }
    }
    const why = (id: string, e: unknown): string => `${ENGINE_MISSING} ${id} (${e instanceof Error ? e.message : String(e)})`;
    await Promise.all(
      [...wanted].map(async ([key, { id, input }]) => {
        const loader = engines?.[id];
        if (!loader || !pixels) {
          this.missing.add(why(id, new Error('none was handed in')));
          return;
        }
        try {
          const shot = await cachedShot(loader, `${key}|${input.width}x${input.height}|${this.baseUrl}|${input.lang ?? ''}`, (world) => world.shot(input));
          this.#engineShots.set(key, shot);
        } catch (e) {
          this.missing.add(why(id, e));
        }
      }),
    );
  }

  /**
   * Prepare the flight of every `city` layer: fetch the 3D world (once), then build each distinct flight at the frame's size.
   * A world that is not there, or that cannot start here (no WebGL), is recorded as missing and the layers draw the placeholder.
   */
  async #prepareCity(scenes: Pick<FilmSpec, 'scenes'>['scenes']): Promise<void> {
    const flights = new Map<string, CityFlight>();
    for (const scene of scenes) {
      for (const l of scene.layers) {
        if (l.kind !== 'procedural' || l.generator !== 'city') continue;
        const p = resolveGeneratorParams('city', l.params);
        const flight = cityFlightOf(p, scene.artifacts);
        // a path the scene does not have: the layer flies the zoom-out, and the missing artifact is named
        if (typeof p.path === 'string' && p.path !== '' && flight.pathSrc === undefined) this.missing.add(`${CITY_MISSING} (scene ${scene.id} has no camera path "${p.path}")`);
        flights.set(cityKey(flight), flight);
      }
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
    await Promise.all(
      [...flights].map(async ([key, flight]) => {
        try {
          const path = flight.pathSrc === undefined ? undefined : await flightKeysOfArtifact('city', { src: flight.pathSrc }, (src) => this.resolve(src));
          this.#shots.set(key, world.shot(path ? { ...flight, path } : flight, pixels.w, pixels.h));
        } catch (e) {
          this.missing.add(why(e));
        }
      }),
    );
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

  engineShot(key: string): EngineShot | null {
    return this.#engineShots.get(key) ?? null;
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
    // the engine shots stay in the shared cache for the next player of the same film; this one only lets go of its references
    this.#engineShots.clear();
  }
}

export type { DrawableImage, Layer };
