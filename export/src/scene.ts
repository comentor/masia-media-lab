/**
 * One scene of a film on its own: `film render <spec> --scene s07 --out x.mp4` renders from the scene's first frame to its last
 * (`--from`/`--to` at the scene's bounds; given with `--scene`, they are seconds inside the scene). `--layers engine` renders what
 * the scene's lab engine draws instead of the published film's layers: the scene's engine layers are turned on and every other
 * layer of the scene is parked, in a copy of the spec next to the original (so every relative `src` resolves as it does for the
 * film), removed when the render ends.
 */
import { rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ENGINE_GENERATORS, isEngineLayer, sceneSpans, type FilmSpec } from '@masia-media-lab/spec';
import { loadSpecFile, renderFilm, type RenderOptions, type RenderResult } from './render.ts';

/** What a scene render shows: the film's own layers, or the scene's engine layers alone. */
export const SCENE_LAYERS = ['film', 'engine'] as const;
export type SceneLayers = (typeof SCENE_LAYERS)[number];


/** The film seconds a scene plays in (its pause after it not included). Throws for a scene that is not there or is parked. */
export function sceneBounds(spec: Pick<FilmSpec, 'scenes'>, sceneId: string): { fromS: number; toS: number } {
  const span = sceneSpans(spec).find((s) => s.sceneId === sceneId);
  if (!span) {
    const scene = spec.scenes.find((s) => s.id === sceneId);
    throw new Error(scene ? `scene ${sceneId} is parked: it is not on the film's timeline` : `no scene "${sceneId}" (scenes: ${spec.scenes.map((s) => s.id).join(', ')})`);
  }
  return { fromS: span.startMs / 1000, toS: span.endMs / 1000 };
}

/**
 * The spec a scene render plays. `film`: the spec as it is. `engine`: in that scene, the engine layers are on, every other layer
 * is parked and the transition in is dropped (it would blend in the scene before); the other scenes are left alone (they are
 * outside the excerpt). Throws when the scene has no engine layer.
 */
export function sceneSpec(spec: FilmSpec, sceneId: string, layers: SceneLayers): FilmSpec {
  if (layers === 'film') return spec;
  const scene = spec.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error(`no scene "${sceneId}"`);
  if (!scene.layers.some(isEngineLayer)) throw new Error(`scene ${sceneId} has no engine layer (${ENGINE_GENERATORS.join(', ')}) to render`);
  const out = structuredClone(spec);
  const target = out.scenes.find((s) => s.id === sceneId)!;
  // the scene starts on its own picture: a transition in would show the scene before it
  target.transitionIn = { kind: 'cut', ms: 0 };
  target.layers = target.layers.map((l) => {
    const { parked: _parked, ...rest } = l;
    return isEngineLayer(l) ? rest : { ...rest, parked: true };
  });
  return out;
}

export interface SceneRenderOptions extends RenderOptions {
  scene: string;
  layers?: SceneLayers;
  /** An excerpt of the scene, seconds from the scene's start (not the film's); the whole scene by default. */
  fromS?: number;
  toS?: number;
}

/** Render one scene (or an excerpt of it): `renderFilm` over the scene's bounds, of the spec `sceneSpec` makes. `fromS`/`toS` in the result are film seconds. */
export async function renderScene(opts: SceneRenderOptions): Promise<RenderResult & { scene: string; layers: SceneLayers; fromS: number; toS: number }> {
  const { spec } = loadSpecFile(opts.specFile);
  const layers = opts.layers ?? 'film';
  const bounds = sceneBounds(spec, opts.scene);
  const fromS = Math.min(bounds.toS, bounds.fromS + Math.max(0, opts.fromS ?? 0));
  const toS = opts.toS === undefined ? bounds.toS : Math.min(bounds.toS, bounds.fromS + opts.toS);
  const { scene: _scene, layers: _layers, fromS: _from, toS: _to, ...render } = opts;
  if (layers === 'film') return { ...(await renderFilm({ ...render, fromS, toS })), scene: opts.scene, layers, fromS, toS };
  const copy = join(dirname(opts.specFile), `.${basename(opts.specFile, '.json')}.${opts.scene}-${layers}.render.json`);
  writeFileSync(copy, JSON.stringify(sceneSpec(spec, opts.scene, layers), null, 2) + '\n');
  try {
    return { ...(await renderFilm({ ...render, specFile: copy, fromS, toS })), scene: opts.scene, layers, fromS, toS };
  } finally {
    rmSync(copy, { force: true });
  }
}
