import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TOTAL_MS, bench, seedScene, seedSpan, takes, type Bench } from './helpers';

let b: Bench;
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  await b.cleanup();
});

describe('studio_scenes_get', () => {
  it('lists every scene with derived film times and the draft version', async () => {
    const r = await b.call('studio_scenes_get');
    expect(r.success).toBe(true);
    expect(r['draftVersion']).toBe(0);
    expect(r['totalMs']).toBe(TOTAL_MS);
    const scenes = r['scenes'] as Array<{ id: string; startMs: number; endMs: number; place: number }>;
    expect(scenes.map((s) => s.id)).toEqual(['s01', 's02', 's03', 's04']);
    expect(scenes[2]).toMatchObject({ startMs: seedSpan('s03').startMs, endMs: seedSpan('s03').endMs, place: 3 });
  });

  it('can narrow to some scenes and refuses an unknown one with the list of real ids', async () => {
    const some = await b.call('studio_scenes_get', { scenes: ['s02'] });
    expect((some['scenes'] as unknown[]).length).toBe(1);
    const bad = await b.call('studio_scenes_get', { scenes: ['s99'] });
    expect(bad.success).toBe(false);
    expect(bad.message).toContain('s01');
  });

  it('with detail it lists sentence ids and texts, layer ids and the Masia span; without it only counts', async () => {
    const plain = await b.call('studio_scenes_get', { scenes: ['s04'] });
    expect((plain['scenes'] as Array<Record<string, unknown>>)[0]).not.toHaveProperty('sentenceList');
    const r = await b.call('studio_scenes_get', { scenes: ['s04'], detail: true });
    const row = (r['scenes'] as Array<Record<string, unknown>>)[0]!;
    const want = seedScene('s04');
    expect(row['sentenceList']).toEqual(want.sentences.map((x) => ({ id: x.id, startMs: x.startMs, endMs: x.endMs, text: x.text['en'] })));
    expect((row['layerList'] as Array<{ id: string }>).map((l) => l.id)).toEqual(want.layers.map((l) => l.id));
    expect(row['masia']).toMatchObject({ startMs: want.masia!.startMs, endMs: want.masia!.endMs });
  });

  it('does not write: the version stays and the log marks it a read', async () => {
    await b.call('studio_scenes_get');
    expect(await b.version()).toBe(0);
    const log = await b.store.readLog();
    expect(log.at(-1)).toMatchObject({ tool: 'studio_scenes_get', mode: 'read' });
  });
});

describe('studio_scene_add', () => {
  it('inserts after a scene, takes the next free id and bumps the draft version', async () => {
    const r = await b.call('studio_scene_add', { after: 's02', durMs: 4000, title: 'Interlude' });
    expect(r.success).toBe(true);
    expect(r['draftVersion']).toBe(1);
    const spec = await b.spec();
    expect(spec.scenes.map((s) => s.id)).toEqual(['s01', 's02', 's05', 's03', 's04']);
    expect(spec.scenes[2]).toMatchObject({ title: 'Interlude', durMs: 4000, parked: false });
    expect(r['filmMs']).toBe(TOTAL_MS + 4000);
  });

  it('refuses an id the film format does not allow, and changes nothing', async () => {
    for (const id of ['bad id!', '../x', '']) {
      const r = await b.call('studio_scene_add', { durMs: 2000, id });
      expect(r.success, id).toBe(false);
    }
    expect(await b.version()).toBe(0);
    expect((await b.spec()).scenes).toHaveLength(4);
  });

  it('puts a scene first with after: null and last when after is omitted', async () => {
    await b.call('studio_scene_add', { after: null, durMs: 1000 });
    await b.call('studio_scene_add', { durMs: 2000 });
    const ids = (await b.spec()).scenes.map((s) => s.id);
    expect(ids[0]).toBe('s05');
    expect(ids.at(-1)).toBe('s06');
  });

  it('refuses a stale expectedDraftVersion and changes nothing', async () => {
    await b.call('studio_scene_add', { durMs: 1000 });
    const r = await b.call('studio_scene_add', { durMs: 1000, expectedDraftVersion: 0 });
    expect(r.success).toBe(false);
    expect(r['stale']).toBe(true);
    expect(r['draftVersion']).toBe(1);
    expect((await b.spec()).scenes).toHaveLength(5);
  });

  it('accepts the current expectedDraftVersion', async () => {
    const r = await b.call('studio_scene_add', { durMs: 1000, expectedDraftVersion: 0 });
    expect(r.success).toBe(true);
  });

  it('refuses a duplicate id and an unknown anchor as answers, not errors', async () => {
    const dup = await b.call('studio_scene_add', { durMs: 1000, id: 's01' });
    expect(dup).toMatchObject({ success: false, code: 'ID_TAKEN' });
    const unknown = await b.call('studio_scene_add', { durMs: 1000, after: 'nope' });
    expect(unknown).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
    expect(await b.version()).toBe(0);
  });

  it('refuses missing or malformed arguments before touching the file', async () => {
    const r = await b.call('studio_scene_add', { durMs: 'long' });
    expect(r.success).toBe(false);
    expect(r.message).toContain('durMs');
    expect(await b.version()).toBe(0);
  });
});

describe('studio_scene_set', () => {
  it('changes only the fields given', async () => {
    const r = await b.call('studio_scene_set', { scene: 's01', title: 'Very far out', pauseMs: 300 });
    expect(r.success).toBe(true);
    const s = (await b.spec()).scenes[0]!;
    expect(s).toMatchObject({ title: 'Very far out', pauseMs: 300, durMs: seedScene('s01').durMs });
    expect(r['filmMs']).toBe(TOTAL_MS + 300 - seedScene('s01').pauseMs);
  });

  it('refuses to shorten a scene under what is recorded in it', async () => {
    const r = await b.call('studio_scene_set', { scene: 's01', durMs: 3000 });
    expect(r).toMatchObject({ success: false, code: 'SCENE_DUR_BELOW_MATERIAL' });
    expect(await b.version()).toBe(0);
  });

  it('a call that changes nothing writes nothing and keeps the version', async () => {
    const r = await b.call('studio_scene_set', { scene: 's01', durMs: seedScene('s01').durMs });
    expect(r.success).toBe(true);
    expect(r['changes']).toEqual([]);
    expect(await b.version()).toBe(0);
  });

  it('sets a transition', async () => {
    await b.call('studio_scene_set', { scene: 's01', transitionIn: { kind: 'dip', ms: 400 } });
    expect((await b.spec()).scenes[0]!.transitionIn).toEqual({ kind: 'dip', ms: 400 });
  });

  it('is refused on a stale version', async () => {
    await b.call('studio_scene_set', { scene: 's01', title: 'a' });
    const r = await b.call('studio_scene_set', { scene: 's01', title: 'b', expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: false, stale: true });
    expect((await b.spec()).scenes[0]!.title).toBe('a');
  });
});

describe('studio_scene_park', () => {
  it('parks a scene and film time closes the gap, then unparks it', async () => {
    const parked = await b.call('studio_scene_park', { scene: 's02', parked: true });
    expect(parked.success).toBe(true);
    expect(parked['filmMs']).toBe(TOTAL_MS - takes('s02'));
    const back = await b.call('studio_scene_park', { scene: 's02', parked: false });
    expect(back['filmMs']).toBe(TOTAL_MS);
  });

  it('says so when the scene is already in that state and does not write', async () => {
    const r = await b.call('studio_scene_park', { scene: 's02', parked: false });
    expect(r.success).toBe(true);
    expect(r.message).toContain('already');
    expect(await b.version()).toBe(0);
  });

  it('is refused on a stale version', async () => {
    await b.call('studio_scene_park', { scene: 's02', parked: true });
    const r = await b.call('studio_scene_park', { scene: 's03', parked: true, expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: false, stale: true });
    expect((await b.spec()).scenes[2]!.parked).toBe(false);
  });
});

describe('studio_scenes_order', () => {
  it('reorders all scenes', async () => {
    const r = await b.call('studio_scenes_order', { order: ['s04', 's01', 's02', 's03'] });
    expect(r.success).toBe(true);
    expect((await b.spec()).scenes.map((s) => s.id)).toEqual(['s04', 's01', 's02', 's03']);
  });

  it('refuses a partial order and names the missing scenes', async () => {
    const r = await b.call('studio_scenes_order', { order: ['s04', 's01'] });
    expect(r).toMatchObject({ success: false, code: 'ORDER_ILLEGAL' });
    expect(r.message).toContain('s02');
    expect(await b.version()).toBe(0);
  });

  it('is refused on a stale version', async () => {
    await b.call('studio_scene_park', { scene: 's01', parked: true });
    const r = await b.call('studio_scenes_order', { order: ['s04', 's03', 's02', 's01'], expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: false, stale: true });
  });
});
