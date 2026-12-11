import { describe, expect, it } from 'vitest';
import {
  frameRestore, framePlace, frameRetime, frameShelve, layerAdd, layerRemove, layerSet, sentencesSet, hasErrors, validate, type FilmSpec,
} from '../src/index.ts';
import { deepFreeze, edit, loadExample, ok, refused } from './helpers.ts';

const base = (): FilmSpec => deepFreeze(loadExample('lore-short'));
const V0 = { expectedDraftVersion: 0 };

/** s01 with one video layer, 10 s long, narration 500..4000. */
function withVideo(): FilmSpec {
  const placed = ok(framePlace(base(), { sceneId: 's01', src: 'clips/a.mp4', kind: 'video', layerId: 'clip', startMs: 500, endMs: 4_500 }, V0));
  return deepFreeze(placed.spec);
}

describe('framePlace', () => {
  it('places a picture on top with defaults and validates', () => {
    const r = ok(framePlace(base(), { sceneId: 's02', src: 'a.jpg', kind: 'image' }, V0));
    const s = r.spec.scenes[1]!;
    const placed = s.layers.at(-1)!;
    expect(placed).toMatchObject({ id: 'img1', kind: 'image', src: 'a.jpg', startMs: 0, endMs: s.durMs, z: 0, opacity: 1, fit: 'cover' });
    expect(r.spec.draft.version).toBe(1);
    expect(hasErrors(validate(r.spec))).toBe(false);
  });
  it('can place at the bottom and gives video layers a rate', () => {
    const r = ok(framePlace(base(), { sceneId: 's02', src: 'a.mp4', kind: 'video', at: 'bottom' }, V0));
    expect(r.spec.scenes[1]!.layers[0]).toMatchObject({ id: 'vid1', video: { rate: 1 } });
  });
  it('refuses a window outside the scene, a taken id and an unknown scene', () => {
    refused(framePlace(base(), { sceneId: 's01', src: 'a.jpg', kind: 'image', endMs: 999_999 }, V0), 'WINDOW_OUT_OF_SCENE');
    refused(framePlace(base(), { sceneId: 's01', src: 'a.jpg', kind: 'image', startMs: 3_000, endMs: 3_000 }, V0), 'WINDOW_OUT_OF_SCENE');
    refused(framePlace(base(), { sceneId: 's01', src: 'a.jpg', kind: 'image', layerId: 'sky' }, V0), 'ID_TAKEN');
    refused(framePlace(base(), { sceneId: 'zz', src: 'a.jpg', kind: 'image' }, V0), 'SCENE_UNKNOWN');
    refused(framePlace(base(), { sceneId: 's01', src: 'a.jpg', kind: 'image' }, { expectedDraftVersion: 4 }), 'STALE_DRAFT');
  });
});

describe('frameShelve / frameRestore', () => {
  it('round-trips a picture through the shelf and keeps its retime', () => {
    const spec = withVideo();
    const retimed = ok(frameRetime(spec, { sceneId: 's01', layerId: 'clip', rate: 1.5 }, { expectedDraftVersion: 1 })).spec;
    const shelved = ok(frameShelve(retimed, { sceneId: 's01', layerId: 'clip' }, { expectedDraftVersion: 2 }));
    expect(shelved.spec.scenes[0]!.layers.some((l) => l.id === 'clip')).toBe(false);
    expect(shelved.spec.scenes[0]!.shelf).toEqual([{ id: 'clip', kind: 'video', src: 'clips/a.mp4', fit: 'cover', video: { rate: 1.5 } }]);
    const back = ok(frameRestore(shelved.spec, { sceneId: 's01', id: 'clip' }, { expectedDraftVersion: 3 }));
    const l = back.spec.scenes[0]!.layers.at(-1)!;
    expect(l).toMatchObject({ id: 'clip', startMs: 0, z: 0, opacity: 1, video: { rate: 1.5 } });
    expect(back.spec.scenes[0]!.shelf).toEqual([]);
    expect(hasErrors(validate(back.spec))).toBe(false);
  });
  it('refuses to shelve what is not a picture and to restore what is not there', () => {
    refused(frameShelve(base(), { sceneId: 's01', layerId: 'title' }, V0), 'NOT_PICTURE');
    refused(frameShelve(base(), { sceneId: 's01', layerId: 'nope' }, V0), 'LAYER_UNKNOWN');
    refused(frameRestore(base(), { sceneId: 's01', id: 'x' }, V0), 'SHELF_EMPTY');
    const shelved = ok(frameShelve(withVideo(), { sceneId: 's01', layerId: 'clip' }, { expectedDraftVersion: 1 })).spec;
    refused(frameRestore(shelved, { sceneId: 's01', id: 'other' }, { expectedDraftVersion: 2 }), 'LAYER_UNKNOWN');
  });
  it('refuses to restore into an id that is taken, instead of making two layers', () => {
    const shelved = ok(frameShelve(withVideo(), { sceneId: 's01', layerId: 'clip' }, { expectedDraftVersion: 1 })).spec;
    const clash = deepFreeze(edit(shelved, (f) => { f.scenes[0]!.layers[0]!.id = 'clip'; }));
    refused(frameRestore(clash, { sceneId: 's01', id: 'clip' }, { expectedDraftVersion: 2 }), 'ID_TAKEN');
  });
});

describe('frameRetime', () => {
  it('sets a constant rate and keeps the source offset', () => {
    const r = ok(frameRetime(withVideo(), { sceneId: 's01', layerId: 'clip', rate: 0.5 }, { expectedDraftVersion: 1 }));
    expect(r.spec.scenes[0]!.layers.find((l) => l.id === 'clip')!.video).toEqual({ rate: 0.5 });
    expect(r.changes[0]).toMatchObject({ kind: 'layer.retime', layerId: 'clip' });
  });
  it('refuses rates outside 0.25..2 instead of clamping them', () => {
    for (const rate of [0.2, 2.5]) refused(frameRetime(withVideo(), { sceneId: 's01', layerId: 'clip', rate }, { expectedDraftVersion: 1 }), 'RETIME_OUT_OF_RANGE');
  });
  it('accepts piecewise segments and refuses overlapping or inverted ones', () => {
    const good = ok(frameRetime(withVideo(), { sceneId: 's01', layerId: 'clip', segments: [{ fromMs: 0, toMs: 2_000, rate: 1 }, { fromMs: 2_000, toMs: 6_000, rate: 2 }] }, { expectedDraftVersion: 1 }));
    expect(good.spec.scenes[0]!.layers.find((l) => l.id === 'clip')!.video?.segments).toHaveLength(2);
    refused(frameRetime(withVideo(), { sceneId: 's01', layerId: 'clip', segments: [{ fromMs: 0, toMs: 2_000, rate: 1 }, { fromMs: 1_000, toMs: 3_000, rate: 1 }] }, { expectedDraftVersion: 1 }), 'BAD_ARGS');
    refused(frameRetime(withVideo(), { sceneId: 's01', layerId: 'clip', segments: [{ fromMs: 500, toMs: 500, rate: 1 }] }, { expectedDraftVersion: 1 }), 'BAD_ARGS');
  });
  it('fits the clip to the end of the narration and stretches its window with it', () => {
    const spec = withVideo();
    const voiceEnd = Math.max(...spec.scenes[0]!.sentences.map((s) => s.endMs));
    const r = ok(frameRetime(spec, { sceneId: 's01', layerId: 'clip', fitToVoice: true, sourceDurationMs: 5_000 }, { expectedDraftVersion: 1 }));
    const l = r.spec.scenes[0]!.layers.find((x) => x.id === 'clip')!;
    expect(l.endMs).toBe(voiceEnd);
    expect(l.video!.rate).toBeCloseTo(5_000 / (voiceEnd - 500), 3);
  });
  it('explains why fitToVoice cannot run', () => {
    const args = { sceneId: 's01', layerId: 'clip', fitToVoice: true } as const;
    refused(frameRetime(withVideo(), args, { expectedDraftVersion: 1 }), 'SOURCE_DURATION_REQUIRED');
    refused(frameRetime(withVideo(), { ...args, sourceDurationMs: 90_000 }, { expectedDraftVersion: 1 }), 'RETIME_OUT_OF_RANGE');
    const mute = deepFreeze(edit(withVideo(), (f) => { f.scenes[0]!.sentences = []; }));
    refused(frameRetime(mute, { ...args, sourceDurationMs: 5_000 }, { expectedDraftVersion: 1 }), 'NO_NARRATION');
  });
  it('wants exactly one mode and a video layer', () => {
    refused(frameRetime(withVideo(), { sceneId: 's01', layerId: 'clip' }, { expectedDraftVersion: 1 }), 'BAD_ARGS');
    refused(frameRetime(withVideo(), { sceneId: 's01', layerId: 'clip', rate: 1, fitToVoice: true }, { expectedDraftVersion: 1 }), 'BAD_ARGS');
    refused(frameRetime(base(), { sceneId: 's01', layerId: 'sky', rate: 1 }, V0), 'NOT_VIDEO');
  });
  it('is a no-op when nothing changes', () => {
    const spec = withVideo();
    const r = ok(frameRetime(spec, { sceneId: 's01', layerId: 'clip', rate: 1 }, { expectedDraftVersion: 1 }));
    expect(r.spec).toBe(spec);
  });
});

describe('layerAdd / layerSet / layerRemove', () => {
  it('adds a procedural layer with a known generator and refuses unknown generators and bad params', () => {
    const layer = { kind: 'procedural', generator: 'starfield', params: { count: 50 }, startMs: 0, endMs: 1_000 } as const;
    const r = ok(layerAdd(base(), { sceneId: 's01', layer }, V0));
    expect(r.spec.scenes[0]!.layers.at(-1)).toMatchObject({ id: 'gen1', generator: 'starfield', z: 0, opacity: 1 });
    refused(layerAdd(base(), { sceneId: 's01', layer: { ...layer, generator: 'lava' } }, V0), 'LAYER_ILLEGAL');
    refused(layerAdd(base(), { sceneId: 's01', layer: { ...layer, params: { count: -3 } } }, V0), 'LAYER_ILLEGAL');
    refused(layerAdd(base(), { sceneId: 's01', layer: { ...layer, endMs: 99_999 } }, V0), 'WINDOW_OUT_OF_SCENE');
  });
  it('adds a text layer and refuses text in a language the film does not have', () => {
    const text = { kind: 'text', startMs: 0, endMs: 1_000, text: { value: { en: 'Hi' }, style: 'caption' } } as const;
    ok(layerAdd(base(), { sceneId: 's01', layer: text }, V0));
    refused(layerAdd(base(), { sceneId: 's01', layer: { ...text, text: { value: { de: 'Hallo' }, style: 'caption' } } }, V0), 'LAYER_ILLEGAL');
  });
  it('patches only the given fields', () => {
    const r = ok(layerSet(base(), { sceneId: 's01', layerId: 'sky', patch: { opacity: 0.5, z: 9 } }, V0));
    const sky = r.spec.scenes[0]!.layers.find((l) => l.id === 'sky')!;
    expect(sky).toMatchObject({ opacity: 0.5, z: 9, generator: 'gradient' });
    expect(r.changes.map((c) => c.field).sort()).toEqual(['opacity', 'z']);
    refused(layerSet(base(), { sceneId: 's01', layerId: 'sky', patch: { endMs: 999_999 } }, V0), 'WINDOW_OUT_OF_SCENE');
    refused(layerSet(base(), { sceneId: 's01', layerId: 'sky', patch: { z: 999 } }, V0), 'LAYER_ILLEGAL');
    const same = base();
    expect(ok(layerSet(same, { sceneId: 's01', layerId: 'sky', patch: { z: same.scenes[0]!.layers[0]!.z } }, V0)).spec).toBe(same);
  });
  it('removes a layer', () => {
    const r = ok(layerRemove(base(), { sceneId: 's01', layerId: 'sky' }, V0));
    expect(r.spec.scenes[0]!.layers.some((l) => l.id === 'sky')).toBe(false);
    refused(layerRemove(base(), { sceneId: 's01', layerId: 'sky2' }, V0), 'LAYER_UNKNOWN');
  });
});

describe('sentencesSet', () => {
  it('replaces the narration and refuses overlaps, order, bounds and unknown languages', () => {
    const s = (id: string, startMs: number, endMs: number, text: Record<string, string> = { en: id }) => ({ id, text, startMs, endMs });
    ok(sentencesSet(base(), { sceneId: 's01', sentences: [s('a', 100, 900), s('b', 1_000, 1_900)] }, V0));
    refused(sentencesSet(base(), { sceneId: 's01', sentences: [s('a', 100, 900), s('b', 800, 1_900)] }, V0), 'CUES_ILLEGAL');
    refused(sentencesSet(base(), { sceneId: 's01', sentences: [s('b', 1_000, 1_900), s('a', 100, 900)] }, V0), 'CUES_ILLEGAL');
    refused(sentencesSet(base(), { sceneId: 's01', sentences: [s('a', 100, 99_999)] }, V0), 'CUES_ILLEGAL');
    refused(sentencesSet(base(), { sceneId: 's01', sentences: [s('a', 100, 900, { fr: 'x' })] }, V0), 'CUES_ILLEGAL');
    refused(sentencesSet(base(), { sceneId: 's01', sentences: [s('a', 100, 900), s('a', 1_000, 1_900)] }, V0), 'CUES_ILLEGAL');
  });
  it('is a no-op for the same sentences', () => {
    const spec = base();
    expect(ok(sentencesSet(spec, { sceneId: 's01', sentences: spec.scenes[0]!.sentences }, V0)).spec).toBe(spec);
  });
});
