import { GENERATORS, isGeneratorId, resolveGeneratorParams, type Artifact, type GeneratorId, type ParamValue } from '@masia-media-lab/spec';
import { drawCity } from './city.ts';
import { drawEngine, engineParamsOf, isEngineId } from './engine.ts';
import { drawGosper } from './gosper.ts';
import { drawGradient, drawSolid } from './gradient.ts';
import { drawHighway } from './highway.ts';
import { drawStarfield } from './starfield.ts';
import { drawTraffic } from './traffic.ts';
import type { Ctx2D, GenArea, GenEnv, Generator } from './types.ts';

export { areaOf, OVERSCAN } from './types.ts';
export type { Ctx2D, GenArea, GenEnv, GenInput, Generator, Resolved } from './types.ts';
export type { CityFlight, CityShot, CityWorld, CityWorldLoader } from './city.ts';
export { ENGINE_IDS, engineKey, engineParamsOf, isEngineId } from './engine.ts';
export type { EngineId, EngineInput, EngineLoader, EngineLoaders, EngineShot, EngineWorld } from './engine.ts';

/**
 * The drawing function of every generator the spec lists. Typed as a complete record over the spec's `GeneratorId`:
 * when the spec appends an id, this file stops compiling until the player can draw it. The scene engines draw the shot their
 * package prepared (`./engine.ts`); without one they answer false.
 */
export const DRAWERS: Readonly<Record<GeneratorId, Generator>> = Object.freeze({
  starfield: drawStarfield,
  gradient: drawGradient,
  gosper: drawGosper,
  traffic: drawTraffic,
  solid: drawSolid,
  city: drawCity,
  sphere: drawEngine('sphere'),
  island: drawEngine('island'),
  pickup: drawEngine('pickup'),
  'comic-flip': drawEngine('comic-flip'),
  papyrus: drawEngine('papyrus'),
  highway: drawHighway,
});

export const GENERATOR_IDS: readonly GeneratorId[] = GENERATORS;

/**
 * Draw one procedural layer at layer-local time `tMs`: defaults filled in from the spec's table (a scene engine fills its own),
 * and the reserved `timeOffsetMs` param added to the time (it keeps traffic and twinkle continuous across a split scene).
 * Returns false for an id the player does not know (a spec from a newer writer), and for a generator that could not draw
 * because the host did not provide what it needs (`env`: a `city` layer without a world, an engine layer without its engine).
 * `artifacts` are the artifacts of the layer's scene.
 */
export function drawGenerator(
  id: string,
  ctx: Ctx2D,
  area: GenArea,
  params: Record<string, ParamValue> | undefined,
  tMs: number,
  env?: GenEnv,
  artifacts?: readonly Artifact[],
): boolean {
  if (!isGeneratorId(id)) return false;
  const p = isEngineId(id) ? engineParamsOf(params) : resolveGeneratorParams(id, params);
  const raw = params?.['timeOffsetMs'];
  const offset = typeof raw === 'number' ? raw : 0;
  return DRAWERS[id]({ ctx, area, p, tMs: tMs + offset, env, artifacts }) !== false;
}
