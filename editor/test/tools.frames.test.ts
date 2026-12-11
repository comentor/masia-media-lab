import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bench, seedScene, type Bench } from './helpers';

let b: Bench;
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  await b.cleanup();
});

const layerOf = async (scene: string, id: string) => (await b.spec()).scenes.find((s) => s.id === scene)!.layers.find((l) => l.id === id);

describe('studio_frame_place / shelve / restore', () => {
  it('places a picture on top for the whole scene by default and bumps the draft version', async () => {
    const r = await b.call('studio_frame_place', { scene: 's02', src: 'stills/moon.png', kind: 'image', expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    const spec = await b.spec();
    const layers = spec.scenes[1]!.layers;
    expect(layers.at(-1)).toMatchObject({ id: 'img1', kind: 'image', src: 'stills/moon.png', startMs: 0, endMs: seedScene('s02').durMs, opacity: 1, fit: 'cover' });
  });

  it('puts a layer at the bottom with at: "bottom", under a window and an explicit id', async () => {
    await b.call('studio_frame_place', { scene: 's02', src: 'a.mp4', kind: 'video', layer: 'plate', at: 'bottom', startMs: 1000, endMs: 3000 });
    const layers = (await b.spec()).scenes[1]!.layers;
    expect(layers[0]).toMatchObject({ id: 'plate', kind: 'video', startMs: 1000, endMs: 3000 });
  });

  it('refuses a window outside the scene, a taken id and an unknown scene as answers', async () => {
    const out = await b.call('studio_frame_place', { scene: 's02', src: 'a.png', kind: 'image', endMs: seedScene('s02').durMs + 1 });
    expect(out).toMatchObject({ success: false, code: 'WINDOW_OUT_OF_SCENE' });
    const taken = await b.call('studio_frame_place', { scene: 's02', src: 'a.png', kind: 'image', layer: 'sky' });
    expect(taken).toMatchObject({ success: false, code: 'ID_TAKEN' });
    const nowhere = await b.call('studio_frame_place', { scene: 's99', src: 'a.png', kind: 'image' });
    expect(nowhere).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
    expect(await b.version()).toBe(0);
  });

  it('is refused on a stale version', async () => {
    await b.call('studio_scene_set', { scene: 's01', title: 'x' });
    const r = await b.call('studio_frame_place', { scene: 's02', src: 'a.png', kind: 'image', expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: false, stale: true });
    expect(await layerOf('s02', 'img1')).toBeUndefined();
  });

  it('shelves a picture and restores it, window and depth reset', async () => {
    await b.call('studio_frame_place', { scene: 's02', src: 'a.png', kind: 'image', startMs: 500, endMs: 1500, z: 2 });
    const shelved = await b.call('studio_frame_shelve', { scene: 's02', layer: 'img1' });
    expect(shelved.success).toBe(true);
    const mid = (await b.spec()).scenes[1]!;
    expect(mid.layers.some((l) => l.id === 'img1')).toBe(false);
    expect(mid.shelf.map((r) => r.id)).toEqual(['img1']);
    const back = await b.call('studio_frame_restore', { scene: 's02', layer: 'img1' });
    expect(back.success).toBe(true);
    expect(await layerOf('s02', 'img1')).toMatchObject({ startMs: 0, endMs: seedScene('s02').durMs, z: 0 });
    expect((await b.spec()).scenes[1]!.shelf).toEqual([]);
  });

  it('only pictures can be shelved, only shelved ones restored', async () => {
    expect(await b.call('studio_frame_shelve', { scene: 's02', layer: 'sky' })).toMatchObject({ success: false, code: 'NOT_PICTURE' });
    expect(await b.call('studio_frame_shelve', { scene: 's02', layer: 'nope' })).toMatchObject({ success: false, code: 'LAYER_UNKNOWN' });
    expect(await b.call('studio_frame_restore', { scene: 's02', layer: 'img1' })).toMatchObject({ success: false, code: 'SHELF_EMPTY' });
    expect(await b.version()).toBe(0);
  });

  it('shelve and restore are refused on a stale version', async () => {
    await b.call('studio_frame_place', { scene: 's02', src: 'a.png', kind: 'image' });
    const stale = await b.call('studio_frame_shelve', { scene: 's02', layer: 'img1', expectedDraftVersion: 0 });
    expect(stale).toMatchObject({ success: false, stale: true });
    await b.call('studio_frame_shelve', { scene: 's02', layer: 'img1' });
    const staleRestore = await b.call('studio_frame_restore', { scene: 's02', layer: 'img1', expectedDraftVersion: 1 });
    expect(staleRestore).toMatchObject({ success: false, stale: true });
    expect(await layerOf('s02', 'img1')).toBeUndefined();
  });
});

describe('studio_frame_retime', () => {
  const placeVideo = () => b.call('studio_frame_place', { scene: 's02', src: 'clips/run.mp4', kind: 'video' });
  const retime = { scene: 's02', layer: 'vid1', rate: 1.5 };

  it('previews first: the change, a planHash, the film untouched, logged as a preview', async () => {
    await placeVideo();
    const r = await b.call('studio_frame_retime', retime);
    expect(r).toMatchObject({ success: true, preview: true, draftVersion: 1 });
    expect(typeof r['planHash']).toBe('string');
    expect(r.message).toContain('Preview, nothing was changed');
    expect((await layerOf('s02', 'vid1'))?.video?.rate).toBe(1);
    expect(await b.version()).toBe(1);
    expect((await b.store.readLog()).at(-1)).toMatchObject({ tool: 'studio_frame_retime', mode: 'preview' });
  });

  it('applies with apply: true and the preview\'s planHash', async () => {
    await placeVideo();
    const preview = await b.call('studio_frame_retime', retime);
    const r = await b.call('studio_frame_retime', { ...retime, apply: true, planHash: preview['planHash'], expectedDraftVersion: 1 });
    expect(r).toMatchObject({ success: true, draftVersion: 2 });
    expect((await layerOf('s02', 'vid1'))?.video?.rate).toBe(1.5);
    expect((await b.store.readLog()).at(-1)).toMatchObject({ mode: 'write' });
  });

  it('apply without a planHash is refused and says what to do', async () => {
    await placeVideo();
    const r = await b.call('studio_frame_retime', { ...retime, apply: true });
    expect(r).toMatchObject({ success: false, code: 'PLAN_REQUIRED' });
    expect(r.message).toContain('preview');
    expect((await layerOf('s02', 'vid1'))?.video?.rate).toBe(1);
  });

  it('refuses a planHash from before the film changed, or one made for other arguments', async () => {
    await placeVideo();
    const preview = await b.call('studio_frame_retime', retime);
    const other = await b.call('studio_frame_retime', { ...retime, rate: 1.25, apply: true, planHash: preview['planHash'] });
    expect(other).toMatchObject({ success: false, code: 'PLAN_STALE' });
    await b.call('studio_scene_set', { scene: 's01', title: 'moved on' });
    const stale = await b.call('studio_frame_retime', { ...retime, apply: true, planHash: preview['planHash'] });
    expect(stale).toMatchObject({ success: false, code: 'PLAN_STALE' });
    expect((await layerOf('s02', 'vid1'))?.video?.rate).toBe(1);
  });

  it('refuses a stale expectedDraftVersion', async () => {
    await placeVideo();
    const preview = await b.call('studio_frame_retime', retime);
    await b.call('studio_scene_set', { scene: 's01', title: 'moved on' });
    const r = await b.call('studio_frame_retime', { ...retime, apply: true, planHash: preview['planHash'], expectedDraftVersion: 1 });
    expect(r).toMatchObject({ success: false, stale: true, draftVersion: 2 });
  });

  it('refuses a rate outside the limits at the preview, an image layer, and a call with two modes', async () => {
    await placeVideo();
    expect(await b.call('studio_frame_retime', { ...retime, rate: 5 })).toMatchObject({ success: false, code: 'RETIME_OUT_OF_RANGE' });
    await b.call('studio_frame_place', { scene: 's02', src: 'a.png', kind: 'image' });
    expect(await b.call('studio_frame_retime', { scene: 's02', layer: 'img1', rate: 1.2 })).toMatchObject({ success: false, code: 'NOT_VIDEO' });
    expect(await b.call('studio_frame_retime', { ...retime, fitToVoice: true })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await b.call('studio_frame_retime', { ...retime, rate: undefined, fitToVoice: true })).toMatchObject({ success: false, code: 'SOURCE_DURATION_REQUIRED' });
  });

  it('fits the clip to the voice when it is told how long the file is', async () => {
    await placeVideo();
    const r = await b.call('studio_frame_retime', { scene: 's02', layer: 'vid1', fitToVoice: true, sourceDurationMs: 8000 });
    expect(r).toMatchObject({ success: true, preview: true });
    const applied = await b.call('studio_frame_retime', { scene: 's02', layer: 'vid1', fitToVoice: true, sourceDurationMs: 8000, apply: true, planHash: r['planHash'] });
    expect(applied.success).toBe(true);
    const video = (await layerOf('s02', 'vid1'))?.video;
    expect(video?.rate).toBeGreaterThan(0.25);
    expect(video?.rate).not.toBe(1);
  });

  it('says so when the layer already plays like that', async () => {
    await placeVideo();
    const r = await b.call('studio_frame_retime', { ...retime, rate: 1 });
    expect(r).toMatchObject({ success: true, changes: [] });
    expect(r['planHash']).toBeUndefined();
  });
});

describe('studio_frame_scene_read / set (the scene camera)', () => {
  const keys = [
    { tMs: 0, x: 0, y: 0, zoom: 1 },
    { tMs: 2000, x: 0.1, y: -0.05, zoom: 1.4, ease: 'inOutSine' },
  ];

  it('reads the keys, and a sample at a time, without writing', async () => {
    const r = await b.call('studio_frame_scene_read', { scene: 's01', atMs: 1000 });
    expect(r).toMatchObject({ success: true, scene: 's01', draftVersion: 0 });
    expect(r['keys']).toEqual(seedScene('s01').camera.keys);
    expect(r['sample']).toMatchObject({ zoom: expect.any(Number) });
    expect(await b.version()).toBe(0);
    expect((await b.store.readLog()).at(-1)).toMatchObject({ tool: 'studio_frame_scene_read', mode: 'read' });
  });

  it('refuses an unknown scene as an answer', async () => {
    expect(await b.call('studio_frame_scene_read', { scene: 's99' })).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
  });

  it('previews a new key list, then replaces the keys with apply: true and the planHash', async () => {
    const preview = await b.call('studio_frame_scene_set', { scene: 's02', keys });
    expect(preview).toMatchObject({ success: true, preview: true });
    expect((await b.spec()).scenes[1]!.camera.keys).toEqual(seedScene('s02').camera.keys);
    const r = await b.call('studio_frame_scene_set', { scene: 's02', keys, apply: true, planHash: preview['planHash'], expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    const stored = (await b.spec()).scenes[1]!.camera.keys;
    expect(stored).toHaveLength(2);
    expect(stored[1]).toMatchObject({ tMs: 2000, zoom: 1.4, ease: 'inOutSine' });
  });

  it('an empty list makes the camera static', async () => {
    const preview = await b.call('studio_frame_scene_set', { scene: 's01', keys: [] });
    await b.call('studio_frame_scene_set', { scene: 's01', keys: [], apply: true, planHash: preview['planHash'] });
    expect((await b.spec()).scenes[0]!.camera.keys).toEqual([]);
  });

  it('refuses keys out of order, after the scene end, or outside the limits', async () => {
    const unsorted = await b.call('studio_frame_scene_set', { scene: 's02', keys: [keys[1], keys[0]] });
    expect(unsorted).toMatchObject({ success: false, code: 'CAMERA_KEYS_ILLEGAL' });
    const late = await b.call('studio_frame_scene_set', { scene: 's02', keys: [{ tMs: seedScene('s02').durMs + 1, x: 0, y: 0, zoom: 1 }] });
    expect(late).toMatchObject({ success: false, code: 'CAMERA_KEYS_ILLEGAL' });
    const far = await b.call('studio_frame_scene_set', { scene: 's02', keys: [{ tMs: 0, x: 0, y: 0, zoom: 50 }] });
    expect(far).toMatchObject({ success: false, code: 'CAMERA_KEYS_ILLEGAL' });
    expect(await b.version()).toBe(0);
  });

  it('refuses apply without a hash, a stale hash and a stale version', async () => {
    const preview = await b.call('studio_frame_scene_set', { scene: 's02', keys });
    expect(await b.call('studio_frame_scene_set', { scene: 's02', keys, apply: true })).toMatchObject({ success: false, code: 'PLAN_REQUIRED' });
    await b.call('studio_scene_set', { scene: 's01', title: 'moved on' });
    expect(await b.call('studio_frame_scene_set', { scene: 's02', keys, apply: true, planHash: preview['planHash'] })).toMatchObject({ success: false, code: 'PLAN_STALE' });
    expect(await b.call('studio_frame_scene_set', { scene: 's02', keys, apply: true, planHash: preview['planHash'], expectedDraftVersion: 0 })).toMatchObject({ success: false, stale: true });
    expect((await b.spec()).scenes[1]!.camera.keys).toEqual(seedScene('s02').camera.keys);
  });

  it('says so when the camera already has those keys', async () => {
    const r = await b.call('studio_frame_scene_set', { scene: 's01', keys: seedScene('s01').camera.keys });
    expect(r).toMatchObject({ success: true, changes: [] });
    expect(r['planHash']).toBeUndefined();
  });
});
