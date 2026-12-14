import type { CityWorldLoader } from './gen/city.ts';
import type { EngineLoaders } from './gen/engine.ts';
import { countWallReads, type WallReads } from './guard.ts';
import { Assets } from './render/assets.ts';
import { FilmRenderer, playingLang, type FrameInfo } from './render/renderer.ts';
import { domSurface, surfaceOf, type Surface } from './render/surface.ts';
import type { FilmSpec, Lang } from './types.ts';

export interface FilmPlayerOptions {
  spec: FilmSpec;
  /** The URL the spec was loaded from; relative `src` values resolve against it. */
  specUrl: string;
  /** Draw into this canvas (the dev page); otherwise an off-screen surface is made. */
  canvas?: HTMLCanvasElement;
  /** Pixels per design pixel (1 = spec.size). 0.5 renders a half-size preview of the same layout. */
  scale?: number;
  /** The language the film plays in: captions, text layers and the words an engine layer flips on (comic-flip). Default the spec's first. */
  lang?: Lang;
  captions?: 'off' | 'sentence' | 'karaoke';
  masia?: boolean;
  /**
   * Where the 3D world of a `city` layer comes from (`loadCityWorld` in `./city.ts` is the one that loads the city package). Called
   * once and only for a film that has such a layer; without it, or where WebGL is missing, the layer draws the placeholder card.
   */
  city?: CityWorldLoader;
  /**
   * Where the scene engines come from (`ENGINE_LOADERS` in `./engines.ts` loads the five packages). Each is called once and only
   * for a film that has its layer; without one, or where it cannot draw, its layers draw nothing and are reported missing.
   */
  engines?: EngineLoaders;
}

/**
 * The browser runtime: owns the canvas, the assets and the renderer.
 *
 *   const player = await FilmPlayer.create({ spec, specUrl });
 *   await player.prepare(t);   // decode the clip frames t needs (async, may take time)
 *   player.renderAt(t);        // draw t: synchronous, pure, never reads the clock
 */
export class FilmPlayer {
  private constructor(
    readonly spec: FilmSpec,
    readonly assets: Assets,
    readonly renderer: FilmRenderer,
    readonly surface: Surface,
  ) {}

  static async create(opts: FilmPlayerOptions): Promise<FilmPlayer> {
    const scale = opts.scale ?? 1;
    const w = Math.max(1, Math.round(opts.spec.size.w * scale));
    const h = Math.max(1, Math.round(opts.spec.size.h * scale));
    let surface: Surface;
    if (opts.canvas) {
      opts.canvas.width = w;
      opts.canvas.height = h;
      surface = surfaceOf(opts.canvas);
    } else {
      surface = domSurface(w, h);
    }
    const assets = new Assets(opts.specUrl, { city: opts.city, engines: opts.engines, pixels: { w, h }, lang: playingLang(opts.spec, opts.lang) });
    await assets.load(opts.spec);
    const renderer = new FilmRenderer(opts.spec, {
      surface,
      makeSurface: domSurface,
      assets,
      lang: opts.lang,
      captions: opts.captions,
      masia: opts.masia,
    });
    return new FilmPlayer(opts.spec, assets, renderer, surface);
  }

  get totalMs(): number {
    return this.renderer.totalMs;
  }

  /** Decode whatever `renderAt(tMs)` will draw (clip frames). Images and generators need nothing. */
  async prepare(tMs: number): Promise<void> {
    await this.assets.prepareVideo(this.renderer.videoNeeds(tMs));
  }

  /** Draw the film at `tMs` into the surface. Synchronous and pure; see `FilmRenderer`. */
  renderAt(tMs: number): FrameInfo {
    return this.renderer.renderAt(tMs);
  }

  /** `prepare` then `renderAt`. */
  async show(tMs: number): Promise<FrameInfo> {
    await this.prepare(tMs);
    return this.renderAt(tMs);
  }

  /** `renderAt` with the wall-time tripwire on: how many clock or random reads the draw made (expected: 0). */
  renderAtGuarded(tMs: number): { info: FrameInfo; reads: WallReads } {
    const { value, reads } = countWallReads(() => this.renderAt(tMs));
    return { info: value, reads };
  }

  /** The surface's pixels, RGBA, row by row. */
  pixels(): Uint8ClampedArray<ArrayBuffer> {
    return this.surface.ctx.getImageData(0, 0, this.surface.width, this.surface.height).data;
  }

  /** SHA-256 of the pixels, hex. The frame's identity: equal hashes are byte-identical frames. */
  async hash(): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', this.pixels());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  dispose(): void {
    this.assets.dispose();
  }
}
