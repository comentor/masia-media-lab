/**
 * cityFlightSet: change the flight of a `city` layer. A thin typed face on `layerSet`: it names the six things a flight is made
 * of (the seed, where in the flight the layer starts, and the timing of the fly-out), merges them into the layer's params and lets
 * `layerSet` judge the result (each value against `GENERATOR_DEFS`, the rule across them, the window, the scene gate). What it
 * adds is the refusal for a layer that is not a city layer, one `layer.set` change per value that moved (so a preview can say
 * "flightS 6 -> 10" and not "params changed"), and the bounds of `fromS` under that name: not below 0, not past the end of the
 * flight (`layerSet` would name `timeOffsetMs`, which is not what the caller wrote, and only warns about a start after the end).
 *
 * One layer is one flight. A scene split makes each half its own layer, the second half starting where the first one stops
 * (`fromS` = the first half's length), and nothing ties them together afterwards: a change to one half moves the seam.
 */
import { z } from 'zod';
import { resolveGeneratorParams, type ParamValue } from '../generators.ts';
import { LayerSchema, type FilmSpec } from '../schema.ts';
import { layerSet } from './layers.ts';
import { checkDraft, commit, parseArgs, refuse, type Change, type OpResult, type WriteOpts } from './result.ts';
import { findLayer, findScene, isRefusal } from './util.ts';

/** The generator params a flight is made of, in the order a change list names them. */
export const FLIGHT_PARAMS = ['seed', 'flightS', 'holdS', 'gronoS', 'nodeS', 'finalS'] as const;
export type FlightParam = (typeof FLIGHT_PARAMS)[number];

export const CityFlightSetArgs = z
  .object({
    sceneId: z.string().min(1),
    layerId: LayerSchema.shape.id,
    seed: z.number().optional(),
    /** The flight second the layer starts at, from 0 to `flightS`; stored as the layer's `timeOffsetMs`. */
    fromS: z.number().min(0, 'fromS is the flight second the layer starts at: 0 or more').optional(),
    flightS: z.number().optional(),
    holdS: z.number().optional(),
    gronoS: z.number().optional(),
    nodeS: z.number().optional(),
    finalS: z.number().optional(),
  })
  .refine((a) => [...FLIGHT_PARAMS, 'fromS'].some((k) => (a as Record<string, unknown>)[k] !== undefined), {
    message: `name at least one of ${[...FLIGHT_PARAMS, 'fromS'].join(', ')}`,
  });

/** The flight of a city layer as the numbers a person reads: the params with their defaults, and the flight second it starts at. */
export function cityFlight(params: Record<string, ParamValue> | undefined): Record<FlightParam, number> & { fromS: number } {
  const p = resolveGeneratorParams('city', params);
  return {
    seed: p.seed as number, flightS: p.flightS as number, holdS: p.holdS as number, gronoS: p.gronoS as number, nodeS: p.nodeS as number,
    finalS: p.finalS as number, fromS: (p.timeOffsetMs as number) / 1000,
  };
}

export function cityFlightSet(spec: FilmSpec, args: z.input<typeof CityFlightSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(CityFlightSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, a.value.layerId);
  if (isRefusal(layer)) return layer;
  if (layer.kind !== 'procedural' || layer.generator !== 'city') {
    const what = layer.kind === 'procedural' ? (layer.generator ?? 'procedural') : layer.kind;
    return refuse('NOT_CITY', `Layer ${layer.id} is a ${what} layer; only a "city" layer has a flight.`, {
      layerId: layer.id, kind: layer.kind, generator: layer.generator,
    });
  }
  const now = resolveGeneratorParams('city', layer.params);
  if (a.value.fromS !== undefined || a.value.flightS !== undefined) {
    const from = a.value.fromS ?? (now.timeOffsetMs as number) / 1000;
    const flightS = a.value.flightS ?? (now.flightS as number);
    if (from > flightS) {
      return refuse(
        'LAYER_ILLEGAL',
        `fromS ${from} is past the end of the ${flightS} s flight: a layer cannot start after its flight has ended. fromS may be at most flightS (${flightS}).`,
        { fromS: from, flightS },
      );
    }
  }
  const params: Record<string, ParamValue> = { ...(layer.params ?? {}) };
  const changes: Change[] = [];
  const move = (name: string, to: number): void => {
    if (now[name] === to) return;
    params[name] = to;
    changes.push({ kind: 'layer.set', sceneId: scene.id, layerId: layer.id, field: `params.${name}`, from: now[name], to });
  };
  for (const name of FLIGHT_PARAMS) {
    const given = a.value[name];
    if (given !== undefined) move(name, given);
  }
  if (a.value.fromS !== undefined) move('timeOffsetMs', Math.round(a.value.fromS * 1000));
  if (changes.length === 0) return commit(spec, spec, []);
  const out = layerSet(spec, { sceneId: scene.id, layerId: layer.id, patch: { params } }, opts);
  return out.ok ? { ...out, changes } : out;
}
