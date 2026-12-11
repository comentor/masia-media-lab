import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bench, seedScene, type Bench } from './helpers';

let b: Bench;
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  await b.cleanup();
});

describe('studio_masia_attach', () => {
  it('attaches for the narration window by default, lower right', async () => {
    const r = await b.call('studio_masia_attach', { scene: 's01', expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    const s = seedScene('s01');
    const masia = (await b.spec()).scenes[0]!.masia;
    expect(masia).toMatchObject({ startMs: Math.min(...s.sentences.map((x) => x.startMs)), endMs: Math.max(...s.sentences.map((x) => x.endMs)) });
    expect(masia?.seat.x).toBeGreaterThan(0.5);
  });

  it('takes a window, a seat and the porthole', async () => {
    await b.call('studio_masia_attach', { scene: 's02', startMs: 1000, endMs: 3000, seat: { x: 0.2, scale: 0.4 }, porthole: true });
    const masia = (await b.spec()).scenes[1]!.masia;
    expect(masia).toMatchObject({ startMs: 1000, endMs: 3000, porthole: true });
    expect(masia?.seat).toMatchObject({ x: 0.2, scale: 0.4 });
  });

  it('refuses a scene that already has her, a window outside the scene and a seat outside the frame', async () => {
    expect(await b.call('studio_masia_attach', { scene: 's04' })).toMatchObject({ success: false, code: 'MASIA_ALREADY_ATTACHED' });
    expect(await b.call('studio_masia_attach', { scene: 's01', startMs: 0, endMs: seedScene('s01').durMs + 5 })).toMatchObject({ success: false, code: 'WINDOW_OUT_OF_SCENE' });
    expect(await b.call('studio_masia_attach', { scene: 's01', seat: { x: 3 } })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await b.version()).toBe(0);
  });

  it('is refused on a stale version', async () => {
    await b.call('studio_scene_set', { scene: 's02', title: 'x' });
    const r = await b.call('studio_masia_attach', { scene: 's01', expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: false, stale: true });
    expect((await b.spec()).scenes[0]!.masia).toBeUndefined();
  });
});

describe('studio_masia_span', () => {
  it('changes when she is on screen', async () => {
    const r = await b.call('studio_masia_span', { scene: 's04', startMs: 1000, endMs: 4000 });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    expect((await b.spec()).scenes[3]!.masia).toMatchObject({ startMs: 1000, endMs: 4000 });
  });

  it('writes nothing when the span is already that', async () => {
    const { startMs, endMs } = seedScene('s04').masia!;
    const r = await b.call('studio_masia_span', { scene: 's04', startMs, endMs });
    expect(r).toMatchObject({ success: true, changes: [] });
    expect(await b.version()).toBe(0);
  });

  it('refuses a scene without her, a span outside the scene and an end before the start', async () => {
    expect(await b.call('studio_masia_span', { scene: 's01', startMs: 0, endMs: 1000 })).toMatchObject({ success: false, code: 'MASIA_NOT_ATTACHED' });
    expect(await b.call('studio_masia_span', { scene: 's04', startMs: 0, endMs: seedScene('s04').durMs + 1 })).toMatchObject({ success: false, code: 'WINDOW_OUT_OF_SCENE' });
    expect(await b.call('studio_masia_span', { scene: 's04', startMs: 3000, endMs: 3000 })).toMatchObject({ success: false, code: 'WINDOW_OUT_OF_SCENE' });
  });

  it('is refused on a stale version', async () => {
    await b.call('studio_scene_set', { scene: 's02', title: 'x' });
    const r = await b.call('studio_masia_span', { scene: 's04', startMs: 1000, endMs: 4000, expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: false, stale: true });
  });
});

describe('studio_masia_porthole', () => {
  it('turns the frame on and off, and says so when nothing changes', async () => {
    const on = await b.call('studio_masia_porthole', { scene: 's04', porthole: true });
    expect(on.success).toBe(true);
    expect((await b.spec()).scenes[3]!.masia?.porthole).toBe(true);
    expect(await b.call('studio_masia_porthole', { scene: 's04', porthole: true })).toMatchObject({ success: true, changes: [] });
    await b.call('studio_masia_porthole', { scene: 's04', porthole: false });
    expect((await b.spec()).scenes[3]!.masia?.porthole).toBe(false);
  });

  it('refuses a scene without her and a stale version', async () => {
    expect(await b.call('studio_masia_porthole', { scene: 's01', porthole: true })).toMatchObject({ success: false, code: 'MASIA_NOT_ATTACHED' });
    await b.call('studio_scene_set', { scene: 's02', title: 'x' });
    expect(await b.call('studio_masia_porthole', { scene: 's04', porthole: true, expectedDraftVersion: 0 })).toMatchObject({ success: false, stale: true });
  });
});

describe('studio_bed_set', () => {
  const bed = { src: 'music/bed.mp3', gainDb: -12 };

  it('previews, and writes nothing until apply: true with the planHash', async () => {
    const preview = await b.call('studio_bed_set', bed);
    expect(preview).toMatchObject({ success: true, preview: true, draftVersion: 0 });
    expect(typeof preview['planHash']).toBe('string');
    expect((await b.spec()).bed).toBeUndefined();
    expect(await b.version()).toBe(0);
    const r = await b.call('studio_bed_set', { ...bed, apply: true, planHash: preview['planHash'], expectedDraftVersion: 0 });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    expect((await b.spec()).bed).toEqual({ src: 'music/bed.mp3', gainDb: -12, fadeInMs: 1500, fadeOutMs: 3000 });
  });

  it('keeps the fields you leave out, and null removes the bed', async () => {
    const first = await b.call('studio_bed_set', bed);
    await b.call('studio_bed_set', { ...bed, apply: true, planHash: first['planHash'] });
    const quieter = await b.call('studio_bed_set', { src: 'music/bed.mp3', gainDb: -20, fadeOutMs: 5000 });
    await b.call('studio_bed_set', { src: 'music/bed.mp3', gainDb: -20, fadeOutMs: 5000, apply: true, planHash: quieter['planHash'] });
    expect((await b.spec()).bed).toMatchObject({ gainDb: -20, fadeInMs: 1500, fadeOutMs: 5000 });
    const gone = await b.call('studio_bed_set', { src: null });
    await b.call('studio_bed_set', { src: null, apply: true, planHash: gone['planHash'] });
    expect((await b.spec()).bed).toBeUndefined();
  });

  it('apply without a planHash is refused', async () => {
    expect(await b.call('studio_bed_set', { ...bed, apply: true })).toMatchObject({ success: false, code: 'PLAN_REQUIRED' });
    expect((await b.spec()).bed).toBeUndefined();
  });

  it('refuses a planHash from before the film changed, one for other arguments, and a stale version', async () => {
    const preview = await b.call('studio_bed_set', bed);
    const other = await b.call('studio_bed_set', { ...bed, gainDb: -3, apply: true, planHash: preview['planHash'] });
    expect(other).toMatchObject({ success: false, code: 'PLAN_STALE' });
    await b.call('studio_scene_set', { scene: 's02', title: 'moved on' });
    const stale = await b.call('studio_bed_set', { ...bed, apply: true, planHash: preview['planHash'] });
    expect(stale).toMatchObject({ success: false, code: 'PLAN_STALE' });
    const version = await b.call('studio_bed_set', { ...bed, apply: true, planHash: preview['planHash'], expectedDraftVersion: 0 });
    expect(version).toMatchObject({ success: false, stale: true });
    expect((await b.spec()).bed).toBeUndefined();
  });

  it('refuses a gain outside the limits at the preview, and says so when there is nothing to remove', async () => {
    expect(await b.call('studio_bed_set', { ...bed, gainDb: 40 })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await b.call('studio_bed_set', { src: null })).toMatchObject({ success: true, changes: [], message: 'The film has no music bed.' });
  });
});
