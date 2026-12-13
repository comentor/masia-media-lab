import { GENERATORS, isGeneratorId, resolveGeneratorParams, type GeneratorId, type ParamValue } from '@masia-media-lab/spec';
import { drawCity } from './city.ts';
import { drawGosper } from './gosper.ts';
import { drawGradient, drawSolid } from './gradient.ts';
import { drawStarfield } from './starfield.ts';
import { drawTraffic } from './traffic.ts';
import type { Ctx2D, GenArea, GenEnv, Generator } from './types.ts';

export { areaOf, OVERSCAN } from './types.ts';
export type { Ctx2D, GenArea, GenEnv, GenInput, Generator, Resolved } from './types.ts';
export type { CityFlight, CityShot, CityWorld, CityWorldLoader } from './city.ts';

/**
 * The drawing function of every generator the spec lists. Typed as a complete record over the spec's `GeneratorId`:
 * when the spec appends an id, this file stops compiling until the player can draw it.
 */
/**
 * The scene engines (3D packages of their own) that the player cannot draw on a 2D surface yet: they answer false, so the
 * caller draws its placeholder card. Mounting each engine in the player replaces its entry here.
 */
export const ENGINE_SLOTS = ['sphere', 'island', 'pickup', 'comic-flip', 'papyrus'] as const satisfies readonly GeneratorId[];
const engineSlot: Generator = () => false;

export const DRAWERS: Readonly<Record<GeneratorId, Generator>> = Object.freeze({
  starfield: drawStarfield,
  gradient: drawGradient,
  gosper: drawGosper,
  traffic: drawTraffic,
  solid: drawSolid,
  city: drawCity,
  sphere: engineSlot,
  island: engineSlot,
  pickup: engineSlot,
  'comic-flip': engineSlot,
  papyrus: engineSlot,
});

export const GENERATOR_IDS: readonly GeneratorId[] = GENERATORS;

/**
 * Draw one procedural layer at layer-local time `tMs`: defaults filled in from the spec's table, and the reserved
 * `timeOffsetMs` param added to the time (it keeps traffic and twinkle continuous across a split scene).
 * Returns false for an id the player does not know (a spec from a newer writer), and for a generator that could not draw
 * because the host did not provide what it needs (`env`: a `city` layer without a world): the caller draws a placeholder.
 */
export function drawGenerator(id: string, ctx: Ctx2D, area: GenArea, params: Record<string, ParamValue> | undefined, tMs: number, env?: GenEnv): boolean {
  if (!isGeneratorId(id)) return false;
  const p = resolveGeneratorParams(id, params);
  const offset = typeof p.timeOffsetMs === 'number' ? p.timeOffsetMs : 0;
  return DRAWERS[id]({ ctx, area, p, tMs: tMs + offset, env }) !== false;
}
