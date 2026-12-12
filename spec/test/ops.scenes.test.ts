import { describe, expect, it } from 'vitest';
import {
  materialEndMs, sceneAdd, sceneSet, scenePark, scenesGet, scenesOrder, sceneSpans, totalDurationMs, validate, hasErrors,
} from '../src/index.ts';
import { deepFreeze, loadExample, ok, refused } from './helpers.ts';

const base = () => deepFreeze(loadExample('lore-short'));

describe('scenesGet', () => {
  it('lists scenes with place, derived start and total', () => {
    const spec = base();
    const r = scenesGet(spec);
    if (!r.ok) throw new Error('refused');
    expect(r.scenes.map((s) => s.id)).toEqual(['s01', 's02', 's03', 's04']);
    expect(r.scenes[0]).toMatchObject({ place: 1, startMs: 0 });
    expect(r.scenes[1]!.startMs).toBe(spec.scenes[0]!.durMs + spec.scenes[0]!.pauseMs);
    expect(r.totalMs).toBe(totalDurationMs(spec));
    expect(r.draftVersion).toBe(spec.draft.version);
  });
  it('refuses unknown ids', () => {
    refused(scenesGet(base(), { ids: ['nope'] }), 'SCENE_UNKNOWN');
  });
});

describe('sceneAdd', () => {
  it('inserts after a scene, bumps the draft, never mutates the input', () => {
    const spec = base();
    const r = ok(sceneAdd(spec, { after: 's02', durMs: 4000, title: 'New' }, { expectedDraftVersion: 0 }));
    expect(r.spec.scenes.map((s) => s.id)).toEqual(['s01', 's02', 's05', 's03', 's04']);
    expect(r.spec.draft.version).toBe(1);
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]).toMatchObject({ kind: 'scene.add', sceneId: 's05' });
    expect(hasErrors(validate(r.spec))).toBe(false);
    expect(spec.scenes).toHaveLength(4);
  });
  it('appends by default and inserts at the start for after:null', () => {
    const spec = base();
    expect(ok(sceneAdd(spec, { durMs: 1000 }, { expectedDraftVersion: 0 })).spec.scenes.at(-1)!.id).toBe('s05');
    expect(ok(sceneAdd(spec, { after: null, durMs: 1000 }, { expectedDraftVersion: 0 })).spec.scenes[0]!.id).toBe('s05');
  });
  it('refuses a stale draft version', () => {
    const r = refused(sceneAdd(base(), { durMs: 1000 }, { expectedDraftVersion: 7 }), 'STALE_DRAFT');
    expect(r.details).toEqual({ expected: 7, actual: 0 });
  });
  it('refuses bad arguments and unknown anchors', () => {
    refused(sceneAdd(base(), { durMs: 0 }, { expectedDraftVersion: 0 }), 'BAD_ARGS');
    refused(sceneAdd(base(), { durMs: 1000, after: 'zzz' }, { expectedDraftVersion: 0 }), 'SCENE_UNKNOWN');
    refused(sceneAdd(base(), { durMs: 1000, id: 's01' }, { expectedDraftVersion: 0 }), 'ID_TAKEN');
  });
  it('refuses an id the schema would not accept, instead of writing a spec that does not validate', () => {
    for (const id of ['bad id', 'a/b', '../x', '<b>', '-lead', 'x'.repeat(65)]) refused(sceneAdd(base(), { durMs: 1000, id }, { expectedDraftVersion: 0 }), 'BAD_ARGS');
  });
  it('takes an id of letters, digits and . _ : -', () => {
    const r = ok(sceneAdd(base(), { durMs: 1000, id: 'intro.2:a-b_c' }, { expectedDraftVersion: 0 }));
    expect(r.spec.scenes.at(-1)!.id).toBe('intro.2:a-b_c');
    expect(hasErrors(validate(r.spec))).toBe(false);
  });
});

describe('sceneSet', () => {
  it('changes duration, pause and title and reports each field', () => {
    const spec = base();
    const r = ok(sceneSet(spec, { id: 's02', durMs: spec.scenes[1]!.durMs + 1000, pauseMs: 400, title: 'Left' }, { expectedDraftVersion: 0 }));
    expect(r.changes.map((c) => c.field)).toEqual(['durMs', 'pauseMs', 'title']);
    expect(sceneSpans(r.spec)[2]!.startMs).toBe(sceneSpans(spec)[2]!.startMs + 1400);
  });
  it('is a no-op (same spec, no version bump) when nothing changes', () => {
    const spec = base();
    const r = ok(sceneSet(spec, { id: 's01', durMs: spec.scenes[0]!.durMs }, { expectedDraftVersion: 0 }));
    expect(r.spec).toBe(spec);
    expect(r.changes).toEqual([]);
    expect(r.spec.draft.version).toBe(0);
  });
  it('refuses to shorten a scene below its recorded material', () => {
    const spec = base();
    const material = materialEndMs(spec.scenes[0]!);
    const r = refused(sceneSet(spec, { id: 's01', durMs: material - 1 }, { expectedDraftVersion: 0 }), 'SCENE_DUR_BELOW_MATERIAL');
    expect(r.details).toMatchObject({ materialEndMs: material });
    ok(sceneSet(spec, { id: 's01', durMs: material }, { expectedDraftVersion: 0 }));
  });
});

describe('scenePark', () => {
  it('parks a scene: film time closes the gap, id and content stay', () => {
    const spec = base();
    const r = ok(scenePark(spec, { id: 's02', parked: true }, { expectedDraftVersion: 0 }));
    expect(r.spec.scenes).toHaveLength(4);
    expect(sceneSpans(r.spec).map((s) => s.sceneId)).toEqual(['s01', 's03', 's04']);
    expect(totalDurationMs(r.spec)).toBe(totalDurationMs(spec) - spec.scenes[1]!.durMs - spec.scenes[1]!.pauseMs);
    expect(scenePark(r.spec, { id: 's02', parked: true }, { expectedDraftVersion: 1 })).toMatchObject({ ok: true, changes: [] });
  });
});

describe('scenesOrder', () => {
  it('reorders; each scene keeps its own transition', () => {
    const spec = base();
    const r = ok(scenesOrder(spec, { ids: ['s02', 's01', 's03', 's04'] }, { expectedDraftVersion: 0 }));
    expect(r.spec.scenes.map((s) => s.id)).toEqual(['s02', 's01', 's03', 's04']);
    expect(r.spec.scenes[0]!.transitionIn).toEqual(spec.scenes[1]!.transitionIn);
  });
  it('refuses partial orders, duplicates and unknown ids', () => {
    for (const ids of [['s01', 's02'], ['s01', 's01', 's02', 's03', 's04'], ['s01', 's02', 's03', 'sX']]) {
      refused(scenesOrder(base(), { ids }, { expectedDraftVersion: 0 }), 'ORDER_ILLEGAL');
    }
  });
});
