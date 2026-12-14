import { describe, expect, it } from 'vitest';
import {
  CITY_MIN_FLY_SHARE, GENERATOR_DEFS, GENERATORS, hasErrors, layerAdd, paramProblem, crossParamProblems, planSceneSplit, resolveGeneratorParams, sceneSplit, validate, type Layer,
} from '../src/index.ts';
import { V0, V1, cityLayer, loadExample, ok, refused, withCity } from './helpers.ts';

describe('the city generator in the spec', () => {
  it('is a generator with a documented table whose defaults are the miniature flight', () => {
    expect(GENERATORS).toContain('city');
    const defaults = Object.fromEntries(Object.entries(GENERATOR_DEFS.city.params).map(([k, d]) => [k, d.default]));
    expect(defaults).toEqual({ seed: 1, flightS: 6, holdS: 0.6, gronoS: 0.5, nodeS: 0.5, finalS: 1.2, path: '' });
    for (const def of Object.values(GENERATOR_DEFS.city.params)) expect(def.doc.length).toBeGreaterThan(10);
    expect(resolveGeneratorParams('city', { seed: 7 })).toMatchObject({ seed: 7, flightS: 6, timeOffsetMs: 0 });
  });

  it('accepts the defaults and the edges of every documented range', () => {
    const edges: NonNullable<Layer['params']>[] = [{}, { seed: 0 }, { seed: 4_294_967_295 }, { flightS: 1, holdS: 0, gronoS: 0, nodeS: 0, finalS: 0.1 }, { flightS: 20, holdS: 4, gronoS: 0, nodeS: 0, finalS: 20 / 2 - 4 }];
    for (const params of edges) {
      const spec = ok(layerAdd(loadExample('lore-short'), { sceneId: 's01', layer: cityLayer(params) }, V0)).spec;
      expect(hasErrors(validate(spec)), JSON.stringify(params)).toBe(false);
    }
  });

  it.each([
    ['a negative seed', { seed: -1 }, 'param "seed" is -1, below the minimum 0'],
    ['a fractional seed', { seed: 1.5 }, 'param "seed" must be an integer'],
    ['a seed past 32 bits', { seed: 4_294_967_296 }, 'param "seed" is 4294967296, above the maximum 4294967295'],
    ['a flight under a second', { flightS: 0.5 }, 'param "flightS" is 0.5, below the minimum 1'],
    ['a flight over twenty seconds', { flightS: 21 }, 'param "flightS" is 21, above the maximum 20'],
    ['a hold over half the longest flight', { holdS: 10.5 }, 'param "holdS" is 10.5, above the maximum 10'],
    ['a negative hold', { holdS: -0.1 }, 'param "holdS" is -0.1, below the minimum 0'],
    ['a final of zero', { finalS: 0 }, 'param "finalS" is 0, below the minimum 0.1'],
    ['a string for a number', { flightS: 'long' }, 'param "flightS" of "city" must be a number'],
  ] as const)('judges %s the way it judges every param', (_what, params, message) => {
    expect(paramProblem('city', Object.keys(params)[0]!, Object.values(params)[0])).toEqual({ severity: 'error', message });
    refused(layerAdd(loadExample('lore-short'), { sceneId: 's01', layer: cityLayer(params) }, V0), 'LAYER_ILLEGAL');
  });

  it('refuses a flight whose holds and stops leave too little to fly out, in the add and in validate', () => {
    // 0.6 + 2 + 2 + 1.2 = 5.8 of 6 s leaves 0.2 s; the rule asks for 50%
    const params = { gronoS: 2, nodeS: 2 };
    const r = refused(layerAdd(loadExample('lore-short'), { sceneId: 's01', layer: cityLayer(params) }, V0), 'LAYER_ILLEGAL');
    expect(r.message).toContain('holdS + gronoS + nodeS + finalS is 5.8 s of a 6 s flight, which leaves 0.2 s to fly out; at least 3 s (50% of the flight) is needed');
    const spec = loadExample('lore-short');
    spec.scenes[0]!.layers.push({ id: 'world', kind: 'procedural', generator: 'city', params, z: 0, opacity: 1, startMs: 0, endMs: 6_000 });
    const found = validate(spec).filter((p) => p.kind === 'generator-param' && p.severity === 'error');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ layerId: 'world', path: expect.stringContaining('layers[') });
  });

  it('draws the line at exactly the share the table states', () => {
    expect(CITY_MIN_FLY_SHARE).toBe(0.5);
    // 10 s flight, 5 s taken: 5 s left is exactly 50%, accepted; 5.1 s taken is not
    expect(crossParamProblems('city', { flightS: 10, holdS: 1, gronoS: 1.5, nodeS: 1.5, finalS: 1 })).toEqual([]);
    expect(crossParamProblems('city', { flightS: 10, holdS: 1.1, gronoS: 1.5, nodeS: 1.5, finalS: 1 })).toHaveLength(1);
  });

  it('warns, and does not refuse, when the layer plays past the end of the flight', () => {
    const spec = ok(layerAdd(loadExample('lore-short'), { sceneId: 's01', layer: { ...cityLayer({ timeOffsetMs: 1_000 }, 6_000), id: 'world' } }, V0)).spec;
    const warned = validate(spec).filter((p) => p.layerId === 'world');
    expect(warned).toHaveLength(1);
    expect(warned[0]).toMatchObject({ kind: 'generator-param', severity: 'warning' });
    expect(warned[0]!.message).toBe('city flight: the layer plays to flight second 7 but the flight is 6 s long: the camera holds its last view for the last 1 s');
    expect(hasErrors(validate(spec))).toBe(false);
  });

  it('warns for a layer that starts after the flight has ended, and counts timeOffsetMs as the flight second it starts at', () => {
    expect(crossParamProblems('city', { flightS: 6, timeOffsetMs: 6_000 }, 1_000)[0]!.message).toContain('starts at flight second 6, after the 6 s flight has ended');
    expect(crossParamProblems('city', { flightS: 6, timeOffsetMs: 2_000 }, 4_000)).toEqual([]);
    expect(crossParamProblems('city', { flightS: 6, timeOffsetMs: 2_000 }, 4_500)[0]!.message).toContain('plays to flight second 6.5');
    expect(crossParamProblems('starfield', {})).toEqual([]);
  });

  it('keeps the flight continuous across a scene split, the way it does for every generator', () => {
    const spec = withCity({ flightS: 8 }, 6_000);
    const p = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2' });
    if (!p.ok) throw new Error(p.message);
    const cut = p.plan.cutMs;
    const done = ok(sceneSplit(spec, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, V1));
    expect(p.plan.seam.generators).toContainEqual({ layerId: 'world', timeOffsetMs: cut });
    const tail = done.spec.scenes[1]!.layers.find((l) => l.generator === 'city')!;
    expect(tail.params).toMatchObject({ flightS: 8, timeOffsetMs: cut });
  });
});
