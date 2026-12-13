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
  });

  it('names its own argument when fromS is wrong: below 0 is refused as fromS, not as the timeOffsetMs it is stored in', () => {
    const r = refused(cityFlightSet(withCity(), { sceneId: 's01', layerId: 'world', fromS: -1 }, V1), 'BAD_ARGS');
    expect(r.message).toBe('Bad arguments: fromS: fromS is the flight second the layer starts at: 0 or more');
    expect(r.message).not.toContain('timeOffsetMs');
  });

  it('keeps fromS within the flight: up to flightS is allowed (a still view of the last frame), past it is refused', () => {
    const spec = withCity({ flightS: 10 });
    expect(worldOf(ok(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', fromS: 10 }, V1)).spec).params).toEqual({ flightS: 10, timeOffsetMs: 10_000 });
    const r = refused(cityFlightSet(spec, { sceneId: 's01', layerId: 'world', fromS: 10.5 }, V1), 'LAYER_ILLEGAL');
    expect(r.message).toBe('fromS 10.5 is past the end of the 10 s flight: a layer cannot start after its flight has ended. fromS may be at most flightS (10).');
    expect(r.details).toEqual({ fromS: 10.5, flightS: 10 });
  });

  it('judges fromS against the flight it would have after this change, and leaves a hand-edited start alone when neither is touched', () => {
    const late = withCity({ flightS: 10, timeOffsetMs: 8_000 });
    // a shorter flight than the start: refused, naming both numbers
    expect(refused(cityFlightSet(late, { sceneId: 's01', layerId: 'world', flightS: 7 }, V1), 'LAYER_ILLEGAL').message).toContain('fromS 8 is past the end of the 7 s flight');
    // both moved together: fine
    expect(ok(cityFlightSet(late, { sceneId: 's01', layerId: 'world', flightS: 7, fromS: 2 }, V1)).spec.draft.version).toBe(2);
    // a layer a person left starting after its flight (validate only warns) can still have its seed changed
    const past = withCity({ flightS: 6, timeOffsetMs: 9_000 });
    expect(ok(cityFlightSet(past, { sceneId: 's01', layerId: 'world', seed: 5 }, V1)).spec.draft.version).toBe(2);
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
