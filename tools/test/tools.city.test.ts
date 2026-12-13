import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cityFlight, layerAdd, validate, type FilmSpec } from '@masia-media-lab/spec';
import { MAX_DESCRIPTION_CHARS, REGISTRY } from '../src/index.ts';
import { bench, film, type Bench } from './helpers';

/** The short film with one city layer, `world`, on s01 for six seconds, so the film is at draft version 1. */
function withCity(params: Record<string, number> = {}): FilmSpec {
  const out = layerAdd(film(), { sceneId: 's01', layer: { id: 'world', kind: 'procedural', generator: 'city', params, startMs: 0, endMs: 6_000 } }, { expectedDraftVersion: 0 });
  if (!out.ok) throw new Error(out.message);
  return out.spec;
}

let b: Bench;
beforeEach(async () => {
  b = await bench(withCity());
});
afterEach(async () => {
  await b.cleanup();
});

const world = async () => (await b.spec()).scenes[0]!.layers.find((l) => l.id === 'world')!;
const errors = async (): Promise<string[]> => validate(await b.spec()).filter((p) => p.severity === 'error').map((p) => p.message);

describe('studio_city_flight_set', () => {
  it('is a registered tool with a description inside the limit', () => {
    const tool = REGISTRY.tools.find((t) => t.name === 'studio_city_flight_set');
    expect(tool?.write).toBe(true);
    expect(tool!.description).toContain('apply: true');
    // measured, not only declared: defineTool refuses a longer one, and the cap is what a model's tool list can afford
    expect(tool!.description.length).toBeGreaterThan(0);
    expect(tool!.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
  });

  it('tells the caller, in its description, that a split leaves two layers and a change to one moves the seam', () => {
    expect(REGISTRY.tools.find((t) => t.name === 'studio_city_flight_set')!.description).toContain('A scene split leaves each half its own layer');
  });

  it('previews: says what moves, what the layer shows, and writes nothing', async () => {
    const r = await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', seed: 7, flightS: 10, fromS: 2 });
    expect(r).toMatchObject({ success: true, preview: true, draftVersion: 1 });
    expect(r['planHash']).toEqual(expect.any(String));
    expect(r['changes']).toEqual([
      'layer set s01/world params.seed: 1 -> 7',
      'layer set s01/world params.flightS: 6 -> 10',
      'layer set s01/world params.timeOffsetMs: 0 -> 2000',
    ]);
    // the layer is on screen for 6 s of a 10 s flight starting at second 2: it shows seconds 2 to 8 and never holds a view
    expect(r['flight']).toMatchObject({ seed: 7, flightS: 10, fromS: 2, toS: 8, holdsLastViewS: 0 });
    expect(await b.version()).toBe(1);
    expect((await world()).params).toEqual({});
  });

  it('applies the preview it was handed, and the flight is what was asked for', async () => {
    const args = { scene: 's01', layer: 'world', seed: 7, flightS: 10, fromS: 2 };
    const preview = await b.call('studio_city_flight_set', args);
    const r = await b.call('studio_city_flight_set', { ...args, apply: true, planHash: preview['planHash'], expectedDraftVersion: 1 });
    expect(r).toMatchObject({ success: true, draftVersion: 2 });
    expect(r['flight']).toMatchObject({ seed: 7, flightS: 10, fromS: 2 });
    expect(cityFlight((await world()).params)).toEqual({ seed: 7, flightS: 10, holdS: 0.6, gronoS: 0.5, nodeS: 0.5, finalS: 1.2, fromS: 2 });
    expect(await errors()).toEqual([]);
  });

  it('keeps what it was not told to change, and moves only the value named', async () => {
    const first = await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', seed: 9, holdS: 0, gronoS: 1 });
    await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', seed: 9, holdS: 0, gronoS: 1, apply: true, planHash: first['planHash'] });
    const second = await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', flightS: 8 });
    await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', flightS: 8, apply: true, planHash: second['planHash'] });
    expect(cityFlight((await world()).params)).toMatchObject({ seed: 9, holdS: 0, gronoS: 1, flightS: 8 });
  });

  it('says plainly that a layer playing past the end of its flight holds the last view', async () => {
    const r = await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', fromS: 1 });
    expect(r['flight']).toMatchObject({ flightS: 6, fromS: 1, toS: 7, holdsLastViewS: 1 });
  });

  it('writes nothing when the flight is already that', async () => {
    const r = await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', seed: 1, flightS: 6 });
    expect(r).toMatchObject({ success: true, changes: [], message: 'The city flight already looks like that.' });
    expect(await b.version()).toBe(1);
  });

  it('refuses a value outside the table, in the words the spec uses for every generator param', async () => {
    const r = await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', flightS: 90 });
    expect(r).toMatchObject({ success: false, code: 'LAYER_ILLEGAL' });
    expect(String(r['message'])).toContain('param "flightS" is 90, above the maximum 20');
    expect(await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', seed: -3 })).toMatchObject({ success: false, code: 'LAYER_ILLEGAL' });
    expect(await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', seed: 1.5 })).toMatchObject({ success: false, code: 'LAYER_ILLEGAL' });
    expect(await b.version()).toBe(1);
  });

  it('names fromS when fromS is wrong, below 0 or past the end of the flight, and writes nothing', async () => {
    const below = await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', fromS: -2 });
    expect(below).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(String(below['message'])).toContain('fromS');
    expect(String(below['message'])).not.toContain('timeOffsetMs');
    const past = await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', fromS: 7 });
    expect(past).toMatchObject({ success: false, code: 'LAYER_ILLEGAL' });
    expect(String(past['message'])).toContain('fromS 7 is past the end of the 6 s flight');
    expect(await b.version()).toBe(1);
  });

  it('refuses a flight whose holds leave too little to fly out, and says how much is needed', async () => {
    const r = await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', gronoS: 2, nodeS: 2 });
    expect(r).toMatchObject({ success: false, code: 'LAYER_ILLEGAL' });
    expect(String(r['message'])).toContain('which leaves 0.2 s to fly out; at least 3 s (50% of the flight) is needed');
    expect(await b.version()).toBe(1);
  });

  it('refuses a layer that is not a city layer, naming what it is', async () => {
    const sky = (await b.spec()).scenes[0]!.layers.find((l) => l.kind !== 'procedural' || l.generator !== 'city')!;
    const r = await b.call('studio_city_flight_set', { scene: 's01', layer: sky.id, seed: 2 });
    expect(r).toMatchObject({ success: false, code: 'NOT_CITY' });
    expect(String(r['message'])).toContain(`Layer ${sky.id} is a `);
  });

  it('refuses a call that names nothing to change, and an unknown scene or layer', async () => {
    expect(await b.call('studio_city_flight_set', { scene: 's01', layer: 'world' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await b.call('studio_city_flight_set', { scene: 's99', layer: 'world', seed: 2 })).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
    expect(await b.call('studio_city_flight_set', { scene: 's01', layer: 'nope', seed: 2 })).toMatchObject({ success: false, code: 'LAYER_UNKNOWN' });
  });

  it('refuses to write without a preview, and refuses a preview that no longer matches', async () => {
    const args = { scene: 's01', layer: 'world', seed: 7 };
    expect(await b.call('studio_city_flight_set', { ...args, apply: true })).toMatchObject({ success: false, code: 'PLAN_REQUIRED' });
    const preview = await b.call('studio_city_flight_set', args);
    expect(await b.call('studio_city_flight_set', { ...args, seed: 8, apply: true, planHash: preview['planHash'] })).toMatchObject({ success: false, code: 'PLAN_STALE' });
    await b.call('studio_scene_set', { scene: 's02', title: 'moved on' });
    expect(await b.call('studio_city_flight_set', { ...args, apply: true, planHash: preview['planHash'] })).toMatchObject({ success: false, code: 'PLAN_STALE' });
    expect((await world()).params).toEqual({});
  });

  it('is refused on a stale draft version', async () => {
    await b.call('studio_scene_set', { scene: 's02', title: 'x' });
    expect(await b.call('studio_city_flight_set', { scene: 's01', layer: 'world', seed: 2, expectedDraftVersion: 1 })).toMatchObject({ success: false, stale: true });
  });

  it('keeps the flight continuous across a split of the scene, through the tool that splits', async () => {
    const dry = await b.call('studio_scene_split', { scene: 's01', beforeSentence: 's01.2' });
    await b.call('studio_scene_split', { scene: 's01', beforeSentence: 's01.2', planHash: dry['planHash'] });
    const spec = await b.spec();
    const tails = spec.scenes.flatMap((s) => s.layers).filter((l) => l.generator === 'city');
    // the layer lives on in the second scene, starting where the first one stopped
    expect(tails.length).toBeGreaterThanOrEqual(1);
    expect(Math.max(...tails.map((l) => cityFlight(l.params).fromS))).toBeGreaterThan(0);
  });

  it('leaves two layers after a split, tied by nothing: a change to one half does not reach the other', async () => {
    const dry = await b.call('studio_scene_split', { scene: 's01', beforeSentence: 's01.2' });
    await b.call('studio_scene_split', { scene: 's01', beforeSentence: 's01.2', planHash: dry['planHash'] });
    const halves = (await b.spec()).scenes.filter((sc) => sc.layers.some((l) => l.generator === 'city'));
    expect(halves).toHaveLength(2);
    const [first, second] = halves as [FilmSpec['scenes'][number], FilmSpec['scenes'][number]];
    const change = { scene: second.id, layer: 'world', seed: 7 };
    const preview = await b.call('studio_city_flight_set', change);
    await b.call('studio_city_flight_set', { ...change, apply: true, planHash: preview['planHash'] });
    const after = (await b.spec()).scenes;
    const seedOf = (id: string): number => cityFlight(after.find((sc) => sc.id === id)!.layers.find((l) => l.generator === 'city')!.params).seed;
    expect(seedOf(second.id)).toBe(7);
    expect(seedOf(first.id)).toBe(1);
  });
});
