/**
 * engineParamsSet: patch the params of one procedural layer, checked by its generator's own schema (engines.ts). The names the
 * patch gives are set, a null puts that param back to its default, every other param stays as it is. It is a thin face on
 * `layerSet` (which judges the result: each value, the rules across them, the artifacts they name, the scene gate) that adds the
 * refusal of a name the schema does not have and one `layer.set` change per param that moved.
 */
import { z } from 'zod';
import { engineParams, engineParamsSource, resolveEngineParams } from '../engines.ts';
import type { ParamValue } from '../generators.ts';
import { LayerSchema, type FilmSpec } from '../schema.ts';
import { layerSet } from './layers.ts';
import { checkDraft, commit, parseArgs, refuse, type Change, type OpResult, type WriteOpts } from './result.ts';
import { findLayer, findScene, isRefusal } from './util.ts';

export const EngineParamsSetArgs = z.object({
  sceneId: z.string().min(1),
  layerId: LayerSchema.shape.id,
  /** Param name -> new value; null = back to the default. Names left out keep their value. */
  patch: z
    .record(z.string().min(1), z.union([z.number(), z.string(), z.boolean(), z.null()]))
    .refine((p) => Object.keys(p).length > 0, { message: 'name at least one param' }),
});

export function engineParamsSet(spec: FilmSpec, args: z.input<typeof EngineParamsSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(EngineParamsSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const layer = findLayer(scene, a.value.layerId);
  if (isRefusal(layer)) return layer;
  if (layer.kind !== 'procedural' || !layer.generator) {
    return refuse('NOT_PROCEDURAL', `Layer ${layer.id} is a ${layer.kind} layer; only a procedural layer has engine params. Use layerSet for its window, depth and look.`, { layerId: layer.id, kind: layer.kind });
  }
  const generator = layer.generator;
  const schema = engineParams(generator);
  if (schema) {
    const known = new Set([...Object.keys(schema.shape), 'timeOffsetMs']);
    const unknown = Object.keys(a.value.patch).filter((k) => !known.has(k));
    if (unknown.length > 0) {
      return refuse('PARAM_UNKNOWN', `The "${generator}" engine has no param ${unknown.map((k) => `"${k}"`).join(', ')}. Its params: ${[...known].join(', ')}.`, { generator, unknown, known: [...known] });
    }
  }
  const now = resolveEngineParams(generator, layer.params);
  const params: Record<string, ParamValue> = { ...(layer.params ?? {}) };
  const changes: Change[] = [];
  for (const [name, value] of Object.entries(a.value.patch)) {
    if (value === null) {
      if (params[name] === undefined) continue;
      delete params[name];
      const back = engineParamsSource(generator) === 'none' && name !== 'timeOffsetMs' ? undefined : resolveEngineParams(generator, params)[name];
      changes.push({ kind: 'layer.set', sceneId: scene.id, layerId: layer.id, field: `params.${name}`, from: now[name], to: back, note: 'back to the default' });
      continue;
    }
    if (params[name] === value) continue;
    params[name] = value;
    changes.push({ kind: 'layer.set', sceneId: scene.id, layerId: layer.id, field: `params.${name}`, from: now[name], to: value });
  }
  if (changes.length === 0) return commit(spec, spec, []);
  const out = layerSet(spec, { sceneId: scene.id, layerId: layer.id, patch: { params } }, opts);
  return out.ok ? { ...out, changes } : out;
}
