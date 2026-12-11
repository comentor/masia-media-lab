import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validate, type FilmSpec } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import { bench, type Bench } from './helpers';

/** The tools on the real 12-scene film (268.484 s), not only on the short example. */
let b: Bench;
beforeEach(async () => {
  b = await bench(structuredClone(lore12) as FilmSpec);
});
afterEach(async () => {
  await b.cleanup();
});

const errors = async (): Promise<string[]> => validate(await b.spec()).filter((p) => p.severity === 'error').map((p) => p.message);

describe('the tools on the 12-scene film', () => {
  it('reads twelve scenes and 268.484 s', async () => {
    const r = await b.call('studio_scenes_get');
    expect(r).toMatchObject({ success: true, totalMs: 268_484 });
    expect(r['scenes']).toHaveLength(12);
    expect(await errors()).toEqual([]);
  });

  it('splits a scene at a sentence, keeps the runtime to the millisecond and the film valid', async () => {
    const dry = await b.call('studio_scene_split', { scene: 's03', beforeSentence: 's03.4' });
    expect(dry).toMatchObject({ success: true, dryRun: true });
    const r = await b.call('studio_scene_split', { scene: 's03', beforeSentence: 's03.4', planHash: dry['planHash'] });
    expect(r).toMatchObject({ success: true, filmMs: 268_484 });
    expect((await b.spec()).scenes).toHaveLength(13);
    expect(await errors()).toEqual([]);
  });

  it('reorders, renumbers and relays: ids follow their places, then a push and a pull cancel out', async () => {
    const ids = ['s02', 's01', ...Array.from({ length: 10 }, (_, i) => `s${String(i + 3).padStart(2, '0')}`)];
    await b.call('studio_scenes_order', { order: ids });
    const renumber = await b.call('studio_scenes_renumber');
    await b.call('studio_scenes_renumber', { planHash: renumber['planHash'] });
    expect((await b.spec()).scenes.map((s) => s.id)).toEqual(Array.from({ length: 12 }, (_, i) => `s${String(i + 1).padStart(2, '0')}`));
    expect(await errors()).toEqual([]);

    const push = await b.call('studio_scenes_relay', { scene: 's05', deltaMs: 2000 });
    await b.call('studio_scenes_relay', { scene: 's05', deltaMs: 2000, planHash: push['planHash'] });
    expect((await b.spec()).scenes[4]!.pauseMs).toBe(2000);
    const pull = await b.call('studio_scenes_relay', { scene: 's05', deltaMs: -2000 });
    const back = await b.call('studio_scenes_relay', { scene: 's05', deltaMs: -2000, planHash: pull['planHash'] });
    expect(back).toMatchObject({ success: true, filmMs: 268_484 });
  });

  it('adds a character, a bed and a camera move, each valid on the real film', async () => {
    expect(await b.call('studio_masia_attach', { scene: 's02' })).toMatchObject({ success: true });
    expect(await b.call('studio_masia_porthole', { scene: 's02', porthole: true })).toMatchObject({ success: true });
    const bed = await b.call('studio_bed_set', { src: 'music/bed.mp3' });
    expect(await b.call('studio_bed_set', { src: 'music/bed.mp3', apply: true, planHash: bed['planHash'] })).toMatchObject({ success: true });
    const keys = [{ tMs: 0, x: 0, y: 0, zoom: 1 }, { tMs: 4000, x: 0.05, y: 0, zoom: 1.2 }];
    const cam = await b.call('studio_frame_scene_set', { scene: 's02', keys });
    expect(await b.call('studio_frame_scene_set', { scene: 's02', keys, apply: true, planHash: cam['planHash'] })).toMatchObject({ success: true });
    expect(await errors()).toEqual([]);
  });
});

describe('studio_scene_set keeps a picture or a clip under the scene it fills', () => {
  const layerEnd = async (scene: string): Promise<number> => (await b.spec()).scenes.find((s) => s.id === scene)!.layers[0]!.endMs;

  it('lengthens the layer that ran to the end of the scene with it, in one step of the draft version', async () => {
    const start = await b.version();
    const r = await b.call('studio_scene_set', { scene: 's03', durMs: 25_840 + 1000, expectedDraftVersion: start });
    expect(r).toMatchObject({ success: true, filmMs: 268_484 + 1000 });
    expect(r.message).toContain('layer still endMs');
    expect(await layerEnd('s03')).toBe(25_840 + 1000);
    expect(await b.version()).toBe(start + 1);
    expect(await errors()).toEqual([]);
  });

  it('shortens it too, as far as what is recorded in the scene allows', async () => {
    // s03's last sentence ends 430 ms before the scene does
    expect(await b.call('studio_scene_set', { scene: 's03', durMs: 25_840 - 400 })).toMatchObject({ success: true });
    expect(await layerEnd('s03')).toBe(25_840 - 400);
    const before = await b.version();
    const refused = await b.call('studio_scene_set', { scene: 's03', durMs: 25_840 - 1500 });
    expect(refused.success).toBe(false);
    expect(JSON.stringify(refused)).toContain('SCENE_DUR_BELOW_MATERIAL');
    expect(await b.version()).toBe(before);
    expect(await layerEnd('s03')).toBe(25_840 - 400);
  });

  it('leaves a layer that stopped short of the end where it was', async () => {
    const spec = await b.spec();
    const scene = spec.scenes.find((s) => s.id === 's03')!;
    // a layer that stops two seconds early keeps stopping there when the scene grows
    const edited = structuredClone(spec);
    edited.scenes.find((s) => s.id === 's03')!.layers[0]!.endMs -= 2000;
    edited.draft.version += 1;
    await b.store.write(edited, spec.draft.version);
    await b.call('studio_scene_set', { scene: 's03', durMs: scene.durMs + 500 });
    expect(await layerEnd('s03')).toBe(scene.durMs - 2000);
  });
});
