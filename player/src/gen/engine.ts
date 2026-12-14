import type { Artifact, GeneratorId, ParamValue } from '@masia-media-lab/spec';
import type { GenInput } from './types.ts';

/**
 * The scene engines: generators drawn by packages of their own (`sphere`, `island`, `pickup`, `comic-flip`, `papyrus`). This file
 * is the player's side of that seam, the same one the city has (`./city.ts`), and imports no engine code. It says what it needs
 * (`EngineWorld`: a prepared layer that returns an image for a second of the layer), the host hands the engines in
 * (`FilmPlayer.create({ engines })`, see `../engines.ts` for the loaders of the five packages), and `Assets` prepares every
 * engine layer of the film before the first `renderAt`, so drawing stays synchronous.
 *
 * An engine layer whose engine was not handed in, or could not start here, draws nothing and is reported missing: the layers
 * under it (the scene's still, in the film) stay visible.
 */
export const ENGINE_IDS = ['sphere', 'island', 'pickup', 'comic-flip', 'papyrus'] as const satisfies readonly GeneratorId[];
export type EngineId = (typeof ENGINE_IDS)[number];

export const isEngineId = (id: unknown): id is EngineId => typeof id === 'string' && (ENGINE_IDS as readonly string[]).includes(id);

/** What an engine is given to prepare one layer. */
export interface EngineInput {
  /** The layer's params as the spec has them, without the reserved `timeOffsetMs` (the player adds it to the time). The engine fills in its own defaults. */
  readonly params: Readonly<Record<string, ParamValue>>;
  /** The artifacts of the layer's scene: what a param names by id. */
  readonly artifacts: readonly Artifact[];
  /** An artifact's `src` as a URL the page can fetch (a relative one resolves against the spec's own URL). */
  readonly url: (src: string) => string;
  /** The language the film plays in (its voice and captions). An engine with words of its own (comic-flip) reads them in it unless the layer names one. */
  readonly lang?: string;
  /** The frame in surface pixels. */
  readonly width: number;
  readonly height: number;
}

/** One engine layer prepared at a pixel size. */
export interface EngineShot {
  /**
   * The layer at second `layerS` (layer-local time plus `timeOffsetMs`) as an image the size of the frame, valid until the next
   * `frame` call of any shot: the caller copies it at once. Same second, same pixels, whatever was asked before.
   */
  frame(layerS: number): CanvasImageSource;
  /** Let go of what the shot holds (canvases, textures). */
  dispose?(): void;
}

/** An engine package as the player sees it. `shot` rejects when the layer cannot be drawn here (no WebGL, an artifact that does not load). */
export interface EngineWorld {
  shot(input: EngineInput): Promise<EngineShot>;
}

/** How a host hands an engine in: a function, so an engine's code is fetched only for a film that has its layer. */
export type EngineLoader = () => Promise<EngineWorld>;
export type EngineLoaders = Readonly<Partial<Record<EngineId, EngineLoader>>>;

/** The params an engine is given: the layer's own, without `timeOffsetMs`. */
export function engineParamsOf(params: Readonly<Record<string, ParamValue>> | undefined): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const name of Object.keys(params ?? {}).sort()) {
    if (name !== 'timeOffsetMs') out[name] = params![name]!;
  }
  return out;
}

/** Two layers with the same engine, params and scene artifacts share one prepared shot; any other difference keeps them apart. */
export function engineKey(id: EngineId, params: Readonly<Record<string, ParamValue>>, artifacts: readonly Artifact[]): string {
  const own = engineParamsOf(params);
  const arts = artifacts.map((a) => `${a.id}=${a.src}`).sort();
  return `${id}|${JSON.stringify(own)}|${arts.join(',')}`;
}

/**
 * The drawer of an engine id. Layer-local time (plus `timeOffsetMs`) is the layer second. The image fills the frame exactly, as the
 * city's does: the engines frame their own camera, so a film camera that pans or zooms out shows the edge of the layer.
 */
export function drawEngine(id: EngineId) {
  return ({ ctx, area, p, tMs, env, artifacts }: GenInput): false | void => {
    const shot = env?.engineShot?.(engineKey(id, p, artifacts ?? []));
    if (!shot) return false;
    ctx.drawImage(shot.frame(tMs / 1000), 0, 0, area.w, area.h);
  };
}
