import { describe, expect, it } from 'vitest';
import { cityFlight, cityFlightSet, hasErrors, layerSet, runOp, validate, type FilmSpec } from '../src/index.ts';
import { V1, ok, refused, withCity, worldOf } from './helpers.ts';

describe('cityFlightSet', () => {
  it('moves the values it is given and says what moved, one change per value', () => {
    const spec = withCity();
    const r = ok(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', seed: 7, flightS: 10, fromS: 1.5 }, V1));
    expect(worldOf(r.spec).params).toEqual({ seed: 7, flightS: 10, timeOffsetMs: 1_500 });
    expect(r.changes).toEqual([
      { kind: 'layer.set', sceneId: 's01', layerId: 'world', field: 'params.seed', from: 1, to: 7 },
      { kind: 'layer.set', sceneId: 's01', layerId: 'world', field: 'params.flightS', from: 6, to: 10 },
      { kind: 'layer.set', sceneId: 's01', layerId: 'world', field: 'params.timeOffsetMs', from: 0, to: 1_500 },
    ]);
    expect(r.spec.draft.version).toBe(2);
    expect(cityFlight(worldOf(r.spec).params)).toEqual({ seed: 7, flightS: 10, holdS: 0.6, gronoS: 0.5, nodeS: 0.5, finalS: 1.2, fromS: 1.5 });
    expect(hasErrors(validate(r.spec))).toBe(false);
  });

  it('keeps what it was not given, and params of the layer it does not know about', () => {
    const spec = withCity({ seed: 3, flightS: 9 });
    const r = ok(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', holdS: 1 }, V1));
    expect(worldOf(r.spec).params).toEqual({ seed: 3, flightS: 9, holdS: 1 });
  });

  it('changes nothing, and does not move the draft version, when the film already looks like that', () => {
    const spec = withCity({ seed: 3 });
    expect(ok(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', seed: 3 }, V1)).spec).toBe(spec);
    // a value equal to the default is already what the layer does, even when the params do not name it
    const same = ok(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', flightS: 6, fromS: 0 }, V1));
    expect(same.spec).toBe(spec);
    expect(same.changes).toEqual([]);
  });

  it('refuses a value outside the table in the table\'s own words, and writes nothing', () => {
    const spec = withCity();
    const r = refused(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', flightS: 0 }, V1), 'LAYER_ILLEGAL');
    expect(r.message).toBe('param "flightS" is 0, below the minimum 1');
    expect(refused(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', seed: 2.5 }, V1), 'LAYER_ILLEGAL').message).toBe('param "seed" must be an integer');
    expect(refused(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', fromS: -1 }, V1), 'LAYER_ILLEGAL').message).toBe('param "timeOffsetMs" is -1000, below the minimum 0');
  });

  it('refuses a combination that leaves too little to fly out, even when each value is allowed alone', () => {
    const r = refused(cityFlightSet(withCity(), { sceneId: 's01', layerId: 'world', holdS: 3, finalS: 2 }, V1), 'LAYER_ILLEGAL');
    expect(r.message).toContain('leaves 0 s to fly out');
  });

  it('refuses a layer that is not a city layer, an unknown layer and scene, a stale draft and no values at all', () => {
    const spec = withCity();
    expect(refused(cityFlightSet(spec, { sceneId: 's01', layerId: 'sky', seed: 2 }, V1), 'NOT_CITY').message).toBe('Layer sky is a gradient layer; only a "city" layer has a flight.');
    expect(refused(cityFlightSet(spec, { sceneId: 's01', layerId: 'title', seed: 2 }, V1), 'NOT_CITY').message).toContain('is a text layer');
    refused(cityFlightSet(spec, { sceneId: 's01', layerId: 'nope', seed: 2 }, V1), 'LAYER_UNKNOWN');
    refused(cityFlightSet(spec, { sceneId: 's99', layerId: 'world', seed: 2 }, V1), 'SCENE_UNKNOWN');
    refused(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', seed: 2 }, { expectedDraftVersion: 0 }), 'STALE_DRAFT');
    expect(refused(cityFlightSet(spec, { sceneId: 's01', layerId: 'world' }, V1), 'BAD_ARGS').message).toContain('name at least one of');
  });

  it('is the same edit as a layerSet of the whole params, plus the per-value change list', () => {
    const spec = withCity({ seed: 3 });
    const viaTool = ok(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', flightS: 12, holdS: 1 }, V1));
    const viaSet = ok(layerSet(spec, { sceneId: 's01', layerId: 'world', patch: { params: { seed: 3, flightS: 12, holdS: 1 } } }, V1));
    expect(viaTool.spec).toEqual(viaSet.spec);
  });

  it('is in the op table and runs by name', () => {
    const r = runOp(withCity(), 'cityFlightSet', { sceneId: 's01', layerId: 'world', seed: 5 }, V1) as { ok: true; spec: FilmSpec };
    expect(worldOf(r.spec).params).toEqual({ seed: 5 });
  });
});
