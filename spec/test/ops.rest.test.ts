import { describe, expect, it } from 'vitest';
import {
  bedSet, cameraRead, cameraSet, masiaAttach, masiaDetach, masiaSeat, masiaSpan, sampleCamera, hasErrors, validate, type FilmSpec,
} from '../src/index.ts';
import { deepFreeze, loadExample, ok, refused } from './helpers.ts';

const base = (): FilmSpec => deepFreeze(loadExample('lore-short'));
const V0 = { expectedDraftVersion: 0 };

describe('camera', () => {
  it('reads keys and a sampled state without needing a draft version', () => {
    const r = cameraRead(base(), { sceneId: 's01', atMs: 0 });
    if (!r.ok) throw new Error(r.message);
    expect(r.keys).toHaveLength(2);
    expect(r.sample).toMatchObject({ zoom: 1 });
    expect(r.draftVersion).toBe(0);
  });
  it('replaces keys, rounding to the editor precision', () => {
    const r = ok(cameraSet(base(), { sceneId: 's01', keys: [{ tMs: 0, x: 0.123456, y: 0, zoom: 1.0004 }, { tMs: 2_000, x: 0, y: 0.1, zoom: 1.5, rotDeg: 2.26, ease: 'outCubic' }] }, V0));
    expect(r.spec.scenes[0]!.camera.keys).toEqual([
      { tMs: 0, x: 0.123, y: 0, zoom: 1 },
      { tMs: 2_000, x: 0, y: 0.1, zoom: 1.5, rotDeg: 2.3, ease: 'outCubic' },
    ]);
    expect(sampleCamera(r.spec.scenes[0]!.camera, 2_000).zoom).toBe(1.5);
    expect(hasErrors(validate(r.spec))).toBe(false);
  });
  it('removes the move with an empty list and refuses unsorted, late or out-of-limit keys', () => {
    expect(ok(cameraSet(base(), { sceneId: 's01', keys: [] }, V0)).spec.scenes[0]!.camera.keys).toEqual([]);
    const key = (tMs: number, zoom = 1) => ({ tMs, x: 0, y: 0, zoom });
    refused(cameraSet(base(), { sceneId: 's01', keys: [key(1_000), key(500)] }, V0), 'CAMERA_KEYS_ILLEGAL');
    refused(cameraSet(base(), { sceneId: 's01', keys: [key(1_000), key(1_000)] }, V0), 'CAMERA_KEYS_ILLEGAL');
    refused(cameraSet(base(), { sceneId: 's01', keys: [key(0), key(999_999)] }, V0), 'CAMERA_KEYS_ILLEGAL');
    refused(cameraSet(base(), { sceneId: 's01', keys: [key(0, 50)] }, V0), 'CAMERA_KEYS_ILLEGAL');
  });
  it('is a no-op for identical keys and refuses a stale draft', () => {
    const spec = base();
    expect(ok(cameraSet(spec, { sceneId: 's01', keys: spec.scenes[0]!.camera.keys }, V0)).spec).toBe(spec);
    refused(cameraSet(spec, { sceneId: 's01', keys: [] }, { expectedDraftVersion: 2 }), 'STALE_DRAFT');
  });
});

describe('masia', () => {
  it('attaches over the narration with a default seat, then spans, seats and detaches', () => {
    const a = ok(masiaAttach(base(), { sceneId: 's02' }, V0));
    const s = a.spec.scenes[1]!;
    expect(s.masia).toMatchObject({ startMs: s.sentences[0]!.startMs, endMs: s.sentences.at(-1)!.endMs, seat: { x: 0.82, y: 0.7, scale: 0.28, tiltDeg: -6 } });
    refused(masiaAttach(a.spec, { sceneId: 's02' }, { expectedDraftVersion: 1 }), 'MASIA_ALREADY_ATTACHED');
    const span = ok(masiaSpan(a.spec, { sceneId: 's02', startMs: 100, endMs: 2_000 }, { expectedDraftVersion: 1 }));
    expect(span.spec.scenes[1]!.masia).toMatchObject({ startMs: 100, endMs: 2_000 });
    const seat = ok(masiaSeat(span.spec, { sceneId: 's02', seat: { x: 0.5, tiltDeg: 3.14159 }, porthole: true }, { expectedDraftVersion: 2 }));
    expect(seat.spec.scenes[1]!.masia).toMatchObject({ seat: { x: 0.5, y: 0.7, scale: 0.28, tiltDeg: 3.1 }, porthole: true });
    const gone = ok(masiaDetach(seat.spec, { sceneId: 's02' }, { expectedDraftVersion: 3 }));
    expect('masia' in gone.spec.scenes[1]!).toBe(false);
    expect(hasErrors(validate(gone.spec))).toBe(false);
  });
  it('refuses spans outside the scene, seats outside the range and edits to an empty scene', () => {
    refused(masiaAttach(base(), { sceneId: 's02', startMs: 0, endMs: 999_999 }, V0), 'WINDOW_OUT_OF_SCENE');
    refused(masiaAttach(base(), { sceneId: 's02', seat: { x: 1.5 } }, V0), 'BAD_ARGS');
    refused(masiaSpan(base(), { sceneId: 's02', startMs: 0, endMs: 500 }, V0), 'MASIA_NOT_ATTACHED');
    refused(masiaSeat(base(), { sceneId: 's02', seat: { x: 0.1 } }, V0), 'MASIA_NOT_ATTACHED');
    const spec = base();
    expect(ok(masiaDetach(spec, { sceneId: 's02' }, V0)).spec).toBe(spec);
  });
});

describe('bedSet', () => {
  it('sets the bed with defaults, keeps the earlier values on a partial update, and removes it with null', () => {
    const a = ok(bedSet(base(), { src: 'music/bed.mp3' }, V0));
    expect(a.spec.bed).toEqual({ src: 'music/bed.mp3', gainDb: -14, fadeInMs: 1_500, fadeOutMs: 3_000 });
    const b = ok(bedSet(a.spec, { src: 'music/bed.mp3', gainDb: -20.04 }, { expectedDraftVersion: 1 }));
    expect(b.spec.bed).toEqual({ src: 'music/bed.mp3', gainDb: -20, fadeInMs: 1_500, fadeOutMs: 3_000 });
    const c = ok(bedSet(b.spec, { src: null }, { expectedDraftVersion: 2 }));
    expect(c.spec.bed).toBeUndefined();
    const spec = base();
    expect(ok(bedSet(spec, { src: null }, V0)).spec).toBe(spec);
  });
  it('refuses a gain outside the range and a stale draft', () => {
    refused(bedSet(base(), { src: 'a.mp3', gainDb: 30 }, V0), 'BAD_ARGS');
    refused(bedSet(base(), { src: 'a.mp3' }, { expectedDraftVersion: 9 }), 'STALE_DRAFT');
  });
});
