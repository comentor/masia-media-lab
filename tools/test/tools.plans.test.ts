import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TOTAL_MS, bench, seedScene, type Bench } from './helpers';

let b: Bench;
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  await b.cleanup();
});

describe('studio_scene_split', () => {
  const split = { scene: 's02', beforeSentence: 's02.2' };

  it('without a planHash it is a dry run: a plan and a hash, nothing written, logged as a preview', async () => {
    const r = await b.call('studio_scene_split', split);
    expect(r).toMatchObject({ success: true, dryRun: true, draftVersion: 0 });
    expect(typeof r['planHash']).toBe('string');
    expect(r['plan']).toMatchObject({ sceneId: 's02', newSceneId: 's05', beforeSentence: 's02.2' });
    expect(r.message).toContain('Nothing was changed');
    expect(await b.version()).toBe(0);
    expect((await b.spec()).scenes).toHaveLength(4);
    expect((await b.store.readLog()).at(-1)).toMatchObject({ tool: 'studio_scene_split', mode: 'preview' });
  });

  it('applies with the planHash: two scenes where one was, the film as long as before', async () => {
    const dry = await b.call('studio_scene_split', split);
    const r = await b.call('studio_scene_split', { ...split, planHash: dry['planHash'], expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: true, draftVersion: 1, filmMs: TOTAL_MS });
    const spec = await b.spec();
    expect(spec.scenes.map((s) => s.id)).toEqual(['s01', 's02', 's05', 's03', 's04']);
    expect(spec.scenes[1]!.durMs + spec.scenes[2]!.durMs).toBeGreaterThanOrEqual(seedScene('s02').durMs - 1);
    expect(spec.scenes[2]!.sentences.map((s) => s.id)).toEqual(['s05.1']);
    expect((await b.store.readLog()).at(-1)).toMatchObject({ tool: 'studio_scene_split', mode: 'write', version: { from: 0, to: 1 } });
  });

  it('refuses a planHash from before the film changed', async () => {
    const dry = await b.call('studio_scene_split', split);
    await b.call('studio_scene_set', { scene: 's03', title: 'Moved on' });
    const r = await b.call('studio_scene_split', { ...split, planHash: dry['planHash'] });
    expect(r).toMatchObject({ success: false, code: 'PLAN_STALE' });
    expect((await b.spec()).scenes).toHaveLength(4);
  });

  it('refuses a planHash made for other arguments, and one that was made up', async () => {
    const dry = await b.call('studio_scene_split', split);
    const other = await b.call('studio_scene_split', { ...split, title: 'Another title', planHash: dry['planHash'] });
    expect(other).toMatchObject({ success: false, code: 'PLAN_STALE' });
    const made = await b.call('studio_scene_split', { ...split, planHash: 'deadbeef' });
    expect(made).toMatchObject({ success: false, code: 'PLAN_STALE' });
    expect(await b.version()).toBe(0);
  });

  it('refuses a stale expectedDraftVersion on the dry run and on the apply', async () => {
    const dry = await b.call('studio_scene_split', split);
    await b.call('studio_scene_park', { scene: 's04', parked: true });
    const again = await b.call('studio_scene_split', { ...split, expectedDraftVersion: 0 });
    expect(again).toMatchObject({ success: false, stale: true, draftVersion: 1 });
    const apply = await b.call('studio_scene_split', { ...split, planHash: dry['planHash'], expectedDraftVersion: 0 });
    expect(apply).toMatchObject({ success: false, stale: true });
    expect((await b.spec()).scenes).toHaveLength(4);
  });

  it('refuses an unknown sentence and the first sentence as answers', async () => {
    expect(await b.call('studio_scene_split', { scene: 's02', beforeSentence: 'nope' })).toMatchObject({ success: false, code: 'SENTENCE_UNKNOWN' });
    const first = await b.call('studio_scene_split', { scene: 's02', beforeSentence: 's02.1' });
    expect(first.success).toBe(false);
    expect(await b.version()).toBe(0);
  });
});

describe('studio_scenes_renumber', () => {
  it('says so when every scene already has the id of its place, and writes nothing', async () => {
    const dry = await b.call('studio_scenes_renumber');
    expect(dry).toMatchObject({ success: true, dryRun: true });
    expect(dry['plan']).toMatchObject({ noop: true });
    const r = await b.call('studio_scenes_renumber', { planHash: dry['planHash'] });
    expect(r).toMatchObject({ success: true, changes: [] });
    expect(await b.version()).toBe(0);
  });

  it('after a reorder: a dry run with the old-to-new map, then the ids follow their places', async () => {
    await b.call('studio_scenes_order', { order: ['s04', 's01', 's02', 's03'] });
    const dry = await b.call('studio_scenes_renumber');
    expect(dry).toMatchObject({ success: true, dryRun: true, draftVersion: 1 });
    expect(dry.message).toContain('s04 -> s01');
    expect(await b.version()).toBe(1);
    const r = await b.call('studio_scenes_renumber', { planHash: dry['planHash'], expectedDraftVersion: 1 });
    expect(r).toMatchObject({ success: true, draftVersion: 2 });
    const spec = await b.spec();
    expect(spec.scenes.map((s) => s.id)).toEqual(['s01', 's02', 's03', 's04']);
    expect(spec.scenes[0]!.sentences[0]!.id).toMatch(/^s01\./);
    expect(spec.scenes[0]!.title).toBe(seedScene('s04').title);
  });

  it('refuses a planHash from before the film changed, and a stale expectedDraftVersion', async () => {
    await b.call('studio_scenes_order', { order: ['s04', 's01', 's02', 's03'] });
    const dry = await b.call('studio_scenes_renumber');
    await b.call('studio_scene_set', { scene: 's02', title: 'Renamed' });
    const stalePlan = await b.call('studio_scenes_renumber', { planHash: dry['planHash'] });
    expect(stalePlan).toMatchObject({ success: false, code: 'PLAN_STALE' });
    const staleVersion = await b.call('studio_scenes_renumber', { planHash: dry['planHash'], expectedDraftVersion: 1 });
    expect(staleVersion).toMatchObject({ success: false, stale: true });
    expect((await b.spec()).scenes.map((s) => s.id)).toEqual(['s04', 's01', 's02', 's03']);
  });
});

describe('studio_scenes_relay', () => {
  it('dry run lists every scene that moves; applying with the hash pushes them right by the delta', async () => {
    const dry = await b.call('studio_scenes_relay', { scene: 's01', deltaMs: 1000 });
    expect(dry).toMatchObject({ success: true, dryRun: true });
    const plan = dry['plan'] as { moves: Array<{ sceneId: string; shiftMs: number }> };
    expect(plan.moves.map((m) => [m.sceneId, m.shiftMs])).toEqual([['s02', 1000], ['s03', 1000], ['s04', 1000]]);
    expect(await b.version()).toBe(0);
    const r = await b.call('studio_scenes_relay', { scene: 's01', deltaMs: 1000, planHash: dry['planHash'], expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: true, draftVersion: 1, filmMs: TOTAL_MS + 1000 });
    expect((await b.spec()).scenes[0]!.pauseMs).toBe(seedScene('s01').pauseMs + 1000);
  });

  it('pulls left from the pause first, and refuses a pull that would cut recorded material', async () => {
    const pause = seedScene('s03').pauseMs;
    expect(pause).toBeGreaterThan(0);
    const dry = await b.call('studio_scenes_relay', { scene: 's03', deltaMs: -pause });
    const r = await b.call('studio_scenes_relay', { scene: 's03', deltaMs: -pause, planHash: dry['planHash'] });
    expect(r).toMatchObject({ success: true, filmMs: TOTAL_MS - pause });
    const tooMuch = await b.call('studio_scenes_relay', { scene: 's01', deltaMs: -60_000 });
    expect(tooMuch).toMatchObject({ success: false, code: 'RELAY_NOT_ABSORBABLE' });
    expect(await b.version()).toBe(1);
  });

  it('the last scene has nothing after it: the dry run says so', async () => {
    const dry = await b.call('studio_scenes_relay', { scene: 's04', deltaMs: 500 });
    expect(dry).toMatchObject({ success: true, dryRun: true });
    expect(dry['plan']).toMatchObject({ noop: true, reason: 'last-scene' });
  });

  it('refuses a planHash from before the film changed, and a stale expectedDraftVersion', async () => {
    const dry = await b.call('studio_scenes_relay', { scene: 's01', deltaMs: 1000 });
    await b.call('studio_scene_set', { scene: 's04', title: 'Last' });
    const stalePlan = await b.call('studio_scenes_relay', { scene: 's01', deltaMs: 1000, planHash: dry['planHash'] });
    expect(stalePlan).toMatchObject({ success: false, code: 'PLAN_STALE' });
    const otherDelta = await b.call('studio_scenes_relay', { scene: 's01', deltaMs: 2000, planHash: dry['planHash'] });
    expect(otherDelta).toMatchObject({ success: false, code: 'PLAN_STALE' });
    const staleVersion = await b.call('studio_scenes_relay', { scene: 's01', deltaMs: 1000, planHash: dry['planHash'], expectedDraftVersion: 0 });
    expect(staleVersion).toMatchObject({ success: false, stale: true });
    expect(await b.version()).toBe(1);
  });

  it('refuses an unknown scene and a parked one', async () => {
    expect(await b.call('studio_scenes_relay', { scene: 's99', deltaMs: 100 })).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
    await b.call('studio_scene_park', { scene: 's02', parked: true });
    expect(await b.call('studio_scenes_relay', { scene: 's02', deltaMs: 100 })).toMatchObject({ success: false, code: 'SCENE_PARKED' });
  });
});
