import { describe, expect, it } from 'vitest';
import {
  hasErrors, layerPlaceAt, planSceneSplit, planScenesRelay, planScenesRenumber, sceneSet, sceneSpans, sceneSplit, scenesOrder, scenesRelay, scenesRenumber,
  totalDurationMs, validate, sampleCamera, bedSet, type FilmSpec, type Layer,
} from '../src/index.ts';
import { deepFreeze, edit, loadExample, ok, refused } from './helpers.ts';

const short = (): FilmSpec => deepFreeze(loadExample('lore-short'));

/** A scene with a known gap between sentences, a video, a generator and a camera move that all span the cut. */
function fixture(): FilmSpec {
  return deepFreeze(
    edit(loadExample('lore-short'), (f) => {
      const s = f.scenes[0]!;
      s.durMs = 10_000;
      s.pauseMs = 400;
      s.sentences = [
        { id: 's01.1', text: { en: 'One.' }, startMs: 500, endMs: 2_000 },
        { id: 's01.2', text: { en: 'Two.' }, startMs: 3_000, endMs: 4_000 },
        { id: 's01.3', text: { en: 'Three.' }, startMs: 4_020, endMs: 6_000 },
      ];
      const video: Layer = { id: 'clip', kind: 'video', src: 'a.mp4', startMs: 1_000, endMs: 9_000, z: 0, opacity: 1, video: { rate: 2, inMs: 100 } };
      const traffic = s.layers.find((l) => l.generator === 'starfield')!;
      traffic.params = { ...traffic.params, timeOffsetMs: 50 };
      traffic.endMs = 10_000;
      s.layers = s.layers.map((l) => ({ ...l, endMs: Math.min(l.endMs, 10_000) }));
      s.layers.push(video);
      s.camera = { keys: [{ tMs: 0, x: 0, y: 0, zoom: 1 }, { tMs: 8_000, x: 0.08, y: 0, zoom: 1.4 }] };
      s.masia = { startMs: 2_000, endMs: 7_000, seat: { x: 0.8, y: 0.7, scale: 0.3, tiltDeg: 0 } };
      s.transitionIn = { kind: 'cut', ms: 0 };
    }),
  );
}

describe('sceneSplit', () => {
  it('cuts at the midpoint of the gap and keeps the film exactly as long', () => {
    const spec = fixture();
    const p = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2' });
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.cutMs).toBe(2_500);
    expect(p.plan.gap).toMatchObject({ fromMs: 2_000, toMs: 3_000, rule: 'midpoint' });
    expect(p.plan.runtime.deltaMs).toBe(0);
    const r = ok(sceneSplit(spec, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, { expectedDraftVersion: 0 }));
    expect(r.spec.scenes.slice(0, 2).map((s) => s.id)).toEqual(['s01', 's05']);
    expect(totalDurationMs(r.spec)).toBe(totalDurationMs(spec));
    expect(hasErrors(validate(r.spec))).toBe(false);
    const [head, tail] = r.spec.scenes;
    expect(head!.durMs).toBe(2_500);
    expect(head!.pauseMs).toBe(0);
    expect(tail!.durMs).toBe(7_500);
    expect(tail!.pauseMs).toBe(400);
    expect(tail!.transitionIn).toEqual({ kind: 'cut', ms: 0 });
    expect(spec.scenes).toHaveLength(4);
  });

  it('keeps 40 ms after the previous sentence when the gap is narrow, and stops at the next sentence', () => {
    const spec = fixture();
    // gap 4000..4020 is 20 ms wide: min-after (4040) would pass the next sentence, so the cut is capped at its start
    const p = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.3' });
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.cutMs).toBe(4_020);
    expect(p.plan.gap.rule).toBe('at-next-sentence');
    // 100 ms gap: midpoint (50 ms in) would be above 40, but a 60 ms gap's midpoint is 30 ms < 40
    const wide = edit(spec, (f) => { f.scenes[0]!.sentences[2]!.startMs = 4_060; });
    const q = planSceneSplit(wide, { id: 's01', beforeSentence: 's01.3' });
    if (!q.ok) throw new Error(q.message);
    expect(q.plan.cutMs).toBe(4_040);
    expect(q.plan.gap.rule).toBe('min-after-sentence');
  });

  it('refuses the first sentence, unknown sentences, a taken id, a parked scene and overlapping narration', () => {
    const spec = fixture();
    refused(planSceneSplit(spec, { id: 's01', beforeSentence: 's01.1' }), 'SPLIT_BEFORE_OUT_OF_RANGE');
    refused(planSceneSplit(spec, { id: 's01', beforeSentence: 'nope' }), 'SENTENCE_UNKNOWN');
    refused(planSceneSplit(spec, { id: 'zz', beforeSentence: 's01.2' }), 'SCENE_UNKNOWN');
    refused(planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2', newId: 's02' }), 'SPLIT_NEW_ID_TAKEN');
    refused(planSceneSplit(edit(spec, (f) => { f.scenes[0]!.parked = true; }), { id: 's01', beforeSentence: 's01.2' }), 'SPLIT_SCENE_PARKED');
    const overlap = edit(spec, (f) => { f.scenes[0]!.sentences[0]!.endMs = 3_500; });
    refused(planSceneSplit(overlap, { id: 's01', beforeSentence: 's01.2' }), 'SPLIT_SENTENCE_STRADDLES_CUT');
  });

  it('refuses a cut inside the scene\'s own transition', () => {
    const spec = edit(fixture(), (f) => { f.scenes[0]!.transitionIn = { kind: 'crossfade', ms: 3_000 }; });
    refused(planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2' }), 'SPLIT_BEFORE_OUT_OF_RANGE');
  });

  it('continues a video at the source millisecond it reached', () => {
    const spec = fixture();
    const p = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2' });
    if (!p.ok) throw new Error(p.message);
    const r = ok(sceneSplit(spec, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, { expectedDraftVersion: 0 }));
    const head = r.spec.scenes[0]!.layers.find((l) => l.id === 'clip')!;
    const tail = r.spec.scenes[1]!.layers.find((l) => l.id === 'clip')!;
    expect(head.endMs).toBe(2_500);
    expect(tail.startMs).toBe(0);
    expect(tail.endMs).toBe(9_000 - 2_500);
    // 1500 ms played at rate 2 from source 100 ms -> the tail resumes at 100 + 3000
    expect(tail.video).toEqual({ rate: 2, inMs: 3_100 });
    expect(p.plan.seam.videos).toEqual([{ layerId: 'clip', tailInMs: 3_100 }]);
  });

  it('offsets generators so traffic and twinkle do not restart, and leaves layers wholly on one side alone', () => {
    const spec = fixture();
    const p = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2' });
    if (!p.ok) throw new Error(p.message);
    const r = ok(sceneSplit(spec, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, { expectedDraftVersion: 0 }));
    const star = r.spec.scenes[1]!.layers.find((l) => l.generator === 'starfield' && l.id === 'stars-far')!;
    expect(star.params?.timeOffsetMs).toBe(50 + 2_500);
    const title = p.plan.layers.find((l) => l.id === 'title')!;
    expect(title.where).toBe('both'); // the title spans 600..end
    expect(p.plan.layers.every((l) => ['head', 'tail', 'both'].includes(l.where))).toBe(true);
  });

  it('holds the camera state at the cut on both sides and cuts the masia span', () => {
    const spec = fixture();
    const before = sampleCamera(spec.scenes[0]!.camera, 2_500);
    const p = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2' });
    if (!p.ok) throw new Error(p.message);
    const r = ok(sceneSplit(spec, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, { expectedDraftVersion: 0 }));
    const [head, tail] = r.spec.scenes;
    const headEnd = sampleCamera(head!.camera, head!.durMs);
    const tailStart = sampleCamera(tail!.camera, 0);
    for (const k of ['x', 'y', 'zoom'] as const) {
      expect(headEnd[k]).toBeCloseTo(before[k], 9);
      expect(tailStart[k]).toBeCloseTo(before[k], 9);
    }
    // the rest of the move is still there: at the old t=8000 the tail is at its last key
    expect(sampleCamera(tail!.camera, 8_000 - 2_500).zoom).toBeCloseTo(1.4, 9);
    expect(head!.masia).toMatchObject({ startMs: 2_000, endMs: 2_500 });
    expect(tail!.masia).toMatchObject({ startMs: 0, endMs: 4_500 });
    expect(p.plan.seam.masia).toBe('both');
  });

  it('carries a moving layer on from where it was at the cut and gives each fade to its own end', () => {
    const spec = deepFreeze(
      edit(fixture(), (f) => {
        f.scenes[0]!.layers.push({
          id: 'ship', kind: 'image', src: 'ship.webp', startMs: 500, endMs: 8_500, z: 0, opacity: 1, fadeInMs: 300, fadeOutMs: 400,
          placeKeys: [{ tMs: 0, cx: 0.2, cy: 0.5, h: 0.2 }, { tMs: 4_000, cx: 0.6, cy: 0.5, h: 0.4, rotDeg: 20 }, { tMs: 8_000, cx: 0.8, cy: 0.4, h: 0.4 }],
        });
      }),
    );
    const before = layerPlaceAt(spec.scenes[0]!.layers.at(-1)!, 2_000)!;
    const p = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2' });
    if (!p.ok) throw new Error(p.message);
    const r = ok(sceneSplit(spec, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, { expectedDraftVersion: 0 }));
    const head = r.spec.scenes[0]!.layers.find((l) => l.id === 'ship')!;
    const tail = r.spec.scenes[1]!.layers.find((l) => l.src === 'ship.webp')!;
    expect(layerPlaceAt(head, 2_000)).toEqual(before); // 2500 - 500: the head ends where the tail begins
    expect(layerPlaceAt(tail, 0)).toEqual(before);
    expect(layerPlaceAt(tail, 2_000)).toMatchObject({ cx: 0.6, h: 0.4, rotDeg: 20 }); // the old key at 4000 ms in
    expect([head.fadeInMs, head.fadeOutMs, tail.fadeInMs, tail.fadeOutMs]).toEqual([300, undefined, undefined, 400]);
    expect(hasErrors(validate(r.spec))).toBe(false);
  });

  it('re-keys index-numbered sentences of the second half and moves ids, not text', () => {
    const spec = fixture();
    const p = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2' });
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.rekeyed).toEqual([{ from: 's01.2', to: 's05.1' }, { from: 's01.3', to: 's05.2' }]);
    const r = ok(sceneSplit(spec, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, { expectedDraftVersion: 0 }));
    expect(r.spec.scenes[1]!.sentences.map((s) => [s.id, s.text.en, s.startMs])).toEqual([['s05.1', 'Two.', 500], ['s05.2', 'Three.', 1_520]]);
    expect(r.spec.scenes[0]!.sentences.map((s) => s.id)).toEqual(['s01.1']);
  });

  it('refuses without a plan, with a stale plan, and against a stale draft', () => {
    const spec = fixture();
    const p = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.2' });
    if (!p.ok) throw new Error(p.message);
    refused(sceneSplit(spec, { id: 's01', beforeSentence: 's01.2' }, { expectedDraftVersion: 0 }), 'PLAN_REQUIRED');
    // same draft version, different film: the hash covers the whole spec
    const moved = edit(spec, (f) => { f.scenes[2]!.title = 'changed behind the plan'; });
    refused(sceneSplit(moved, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, { expectedDraftVersion: 0 }), 'PLAN_STALE');
    // a plan for another sentence is not valid for this one
    const other = planSceneSplit(spec, { id: 's01', beforeSentence: 's01.3' });
    if (!other.ok) throw new Error(other.message);
    refused(sceneSplit(spec, { id: 's01', beforeSentence: 's01.2', planHash: other.planHash }, { expectedDraftVersion: 0 }), 'PLAN_STALE');
    // an intervening write bumps the draft: the old plan is refused as a stale draft first
    const bumped = ok(sceneSet(spec, { id: 's02', title: 'x' }, { expectedDraftVersion: 0 }));
    refused(sceneSplit(bumped.spec, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, { expectedDraftVersion: 0 }), 'STALE_DRAFT');
    // re-planning against the new film gives a hash that applies
    const again = planSceneSplit(bumped.spec, { id: 's01', beforeSentence: 's01.2' });
    if (!again.ok) throw new Error(again.message);
    expect(again.planHash).not.toBe(p.planHash);
    ok(sceneSplit(bumped.spec, { id: 's01', beforeSentence: 's01.2', planHash: again.planHash }, { expectedDraftVersion: 1 }));
  });

  // 73 splits, each planned and applied: both hash the whole film (planHashOf), the apply checks it, and the result is validated.
  // About 1.7 s on a developer's machine and 5.6 s on the shared Windows runner, past vitest's 5 s default; 30 s leaves room for a
  // runner three times slower still, and a split that hangs still fails
  it('every possible split of both examples is valid, keeps the runtime and the total sentence count', { timeout: 30_000 }, () => {
    for (const name of ['lore-short', 'lore-12'] as const) {
      const spec = deepFreeze(loadExample(name));
      let splits = 0;
      for (const scene of spec.scenes) {
        for (const s of scene.sentences.slice(1)) {
          const p = planSceneSplit(spec, { id: scene.id, beforeSentence: s.id });
          if (!p.ok) throw new Error(`${name} ${scene.id}/${s.id}: ${p.message}`);
          const r = ok(sceneSplit(spec, { id: scene.id, beforeSentence: s.id, planHash: p.planHash }, { expectedDraftVersion: 0 }));
          expect(hasErrors(validate(r.spec)), `${name} ${scene.id}/${s.id}`).toBe(false);
          expect(totalDurationMs(r.spec)).toBe(totalDurationMs(spec));
          expect(r.spec.scenes.reduce((n, x) => n + x.sentences.length, 0)).toBe(spec.scenes.reduce((n, x) => n + x.sentences.length, 0));
          splits += 1;
        }
      }
      expect(splits).toBeGreaterThanOrEqual(name === 'lore-12' ? 60 : 4);
    }
  });
});

describe('scenesRenumber', () => {
  it('is one simultaneous permutation: after a swap, ids follow the new places', () => {
    const spec = short();
    const swapped = ok(scenesOrder(spec, { ids: ['s02', 's01', 's03', 's04'] }, { expectedDraftVersion: 0 }));
    const p = planScenesRenumber(swapped.spec);
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.noop).toBe(false);
    expect(p.plan.mapping.map((m) => `${m.from}>${m.to}`)).toEqual(['s02>s01', 's01>s02', 's03>s03', 's04>s04']);
    const r = ok(scenesRenumber(swapped.spec, { planHash: p.planHash }, { expectedDraftVersion: 1 }));
    expect(r.spec.scenes.map((s) => s.id)).toEqual(['s01', 's02', 's03', 's04']);
    // the scene that was s02 ("Left turns") is now s01 and its sentences moved with it
    expect(r.spec.scenes[0]!.title).toBe('Left turns');
    expect(r.spec.scenes[0]!.sentences.map((s) => s.id)).toEqual(['s01.1', 's01.2']);
    expect(r.spec.scenes[1]!.sentences.map((s) => s.id)).toEqual(['s02.1', 's02.2']);
    expect(hasErrors(validate(r.spec))).toBe(false);
  });

  it('rewrites whole-string addresses only, never mentions', () => {
    const spec = edit(short(), (f) => {
      f.scenes[1]!.layers[0]!.id = 's02:sky'; // address into scene s02
      f.scenes[1]!.layers[1]!.id = 'notes-for-s02'; // a mention
      f.scenes[1]!.layers[2]!.id = 's020.x'; // starts with the id but is another token
    });
    const swapped = ok(scenesOrder(deepFreeze(spec), { ids: ['s02', 's01', 's03', 's04'] }, { expectedDraftVersion: 0 }));
    const p = planScenesRenumber(swapped.spec);
    if (!p.ok) throw new Error(p.message);
    const r = ok(scenesRenumber(swapped.spec, { planHash: p.planHash }, { expectedDraftVersion: 1 }));
    expect(r.spec.scenes[0]!.layers.map((l) => l.id).slice(0, 3)).toEqual(['s01:sky', 'notes-for-s02', 's020.x']);
  });

  it('refuses when a rewritten id would collide, and writes nothing', () => {
    const spec = edit(short(), (f) => {
      f.scenes[1]!.sentences[0]!.id = 's02.1'; // becomes s01.1 after the swap ...
      f.scenes[1]!.sentences[1]!.id = 's01.1'; // ... and this leftover already is s01.1 (a mention that is also an address)
    });
    const swapped = ok(scenesOrder(deepFreeze(spec), { ids: ['s02', 's01', 's03', 's04'] }, { expectedDraftVersion: 0 }));
    const p = planScenesRenumber(swapped.spec);
    const r = refused(p, 'RENUMBER_ID_COLLISION');
    expect(r.details?.collisions).toEqual([{ sceneId: 's01', id: 's01.1' }]);
  });

  it('is a no-op on a film that is already numbered: same object, no draft bump', () => {
    const spec = short();
    const p = planScenesRenumber(spec);
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.noop).toBe(true);
    const r = ok(scenesRenumber(spec, { planHash: p.planHash }, { expectedDraftVersion: 0 }));
    expect(r.spec).toBe(spec);
    expect(r.changes).toEqual([]);
  });

  it('numbers parked scenes in place and widens past 99 scenes', () => {
    const parked = edit(short(), (f) => { f.scenes[1]!.parked = true; f.scenes[1]!.id = 'old'; });
    const p = planScenesRenumber(deepFreeze(parked));
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.mapping[1]).toMatchObject({ from: 'old', to: 's02', parked: true });
    const many = edit(short(), (f) => {
      const proto = f.scenes[0]!;
      f.scenes = Array.from({ length: 101 }, (_, i) => ({ ...structuredClone(proto), id: `x${i}` }));
    });
    const q = planScenesRenumber(many);
    if (!q.ok) throw new Error(q.message);
    expect(q.plan.mapping[0]!.to).toBe('s001');
    expect(q.plan.mapping[100]!.to).toBe('s101');
  });

  it('refuses without a plan and with a stale one', () => {
    const spec = short();
    refused(scenesRenumber(spec, {}, { expectedDraftVersion: 0 }), 'PLAN_REQUIRED');
    const p = planScenesRenumber(spec);
    if (!p.ok) throw new Error(p.message);
    const changed = edit(spec, (f) => { f.scenes[0]!.title = 'moved'; });
    refused(scenesRenumber(changed, { planHash: p.planHash }, { expectedDraftVersion: 0 }), 'PLAN_STALE');
  });
});

describe('scenesRelay', () => {
  it('pushes later scenes right by growing the pause, and shows every scene\'s old and new start', () => {
    const spec = short();
    const p = planScenesRelay(spec, { fromId: 's01', deltaMs: 1_500 });
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.edit).toMatchObject({ pauseMs: { from: 0, to: 1_500 }, durMs: { from: spec.scenes[0]!.durMs, to: spec.scenes[0]!.durMs } });
    expect(p.plan.moves.map((m) => [m.sceneId, m.shiftMs])).toEqual([['s02', 1_500], ['s03', 1_500], ['s04', 1_500]]);
    expect(p.plan.runtime.deltaMs).toBe(1_500);
    const r = ok(scenesRelay(spec, { fromId: 's01', deltaMs: 1_500, planHash: p.planHash }, { expectedDraftVersion: 0 }));
    const spans = sceneSpans(r.spec);
    expect(spans[1]!.startMs).toBe(sceneSpans(spec)[1]!.startMs + 1_500);
    expect(r.spec.scenes[0]!.durMs).toBe(spec.scenes[0]!.durMs);
  });

  it('pulls left through the pause first, then the empty tail, and never into recorded material', () => {
    const spec = edit(short(), (f) => { f.scenes[2]!.pauseMs = 300; f.scenes[2]!.durMs += 1_000; });
    const material = Math.max(...spec.scenes[2]!.sentences.map((s) => s.endMs), ...spec.scenes[2]!.layers.map((l) => l.endMs).filter((e) => e < spec.scenes[2]!.durMs - 1_000 + 1));
    expect(material).toBeGreaterThan(0);
    const p = planScenesRelay(spec, { fromId: 's03', deltaMs: -300 });
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.edit?.pauseMs).toEqual({ from: 300, to: 0 });
    expect(p.plan.edit?.durMs.to).toBe(spec.scenes[2]!.durMs);
    // asking for more than pause + tail slack is refused with the number that would fit
    const tooMuch = planScenesRelay(spec, { fromId: 's03', deltaMs: -(p.plan.absorbableLeftMs + 1) });
    const ref = refused(tooMuch, 'RELAY_NOT_ABSORBABLE');
    expect(ref.details?.absorbableMs).toBe(p.plan.absorbableLeftMs);
  });

  it('refuses a push past the longest pause', () => {
    const r = refused(planScenesRelay(short(), { fromId: 's01', deltaMs: 11_000 }), 'RELAY_NOT_ABSORBABLE');
    expect(r.details?.maxPushMs).toBe(10_000);
  });

  it('is a no-op for the last played scene and for a zero delta', () => {
    const spec = short();
    const last = planScenesRelay(spec, { fromId: 's04', deltaMs: 500 });
    if (!last.ok) throw new Error(last.message);
    expect(last.plan).toMatchObject({ noop: true, reason: 'last-scene' });
    const r = ok(scenesRelay(spec, { fromId: 's04', deltaMs: 500, planHash: last.planHash }, { expectedDraftVersion: 0 }));
    expect(r.spec).toBe(spec);
    const zero = planScenesRelay(spec, { fromId: 's01', deltaMs: 0 });
    if (!zero.ok) throw new Error(zero.message);
    expect(zero.plan.reason).toBe('zero-delta');
  });

  it('treats a parked last scene correctly: the last PLAYED scene has no window', () => {
    const spec = edit(short(), (f) => { f.scenes[3]!.parked = true; });
    const p = planScenesRelay(spec, { fromId: 's03', deltaMs: 500 });
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.reason).toBe('last-scene');
    expect(p.plan.parked).toEqual(['s04']);
    refused(planScenesRelay(spec, { fromId: 's04', deltaMs: 500 }), 'SCENE_PARKED');
  });

  it('reports the bed as unmoved and never edits it', () => {
    const withBed = ok(bedSet(short(), { src: 'bed.mp3' }, { expectedDraftVersion: 0 })).spec;
    const p = planScenesRelay(withBed, { fromId: 's01', deltaMs: 1_000 });
    if (!p.ok) throw new Error(p.message);
    expect(p.plan.bed).toEqual({ src: 'bed.mp3', moved: false });
    const r = ok(scenesRelay(withBed, { fromId: 's01', deltaMs: 1_000, planHash: p.planHash }, { expectedDraftVersion: 1 }));
    expect(r.spec.bed).toEqual(withBed.bed);
  });

  it('refuses without a plan and with a plan for another delta', () => {
    const spec = short();
    refused(scenesRelay(spec, { fromId: 's01', deltaMs: 500 }, { expectedDraftVersion: 0 }), 'PLAN_REQUIRED');
    const p = planScenesRelay(spec, { fromId: 's01', deltaMs: 500 });
    if (!p.ok) throw new Error(p.message);
    refused(scenesRelay(spec, { fromId: 's01', deltaMs: 600, planHash: p.planHash }, { expectedDraftVersion: 0 }), 'PLAN_STALE');
    refused(scenesRelay(spec, { fromId: 's01', deltaMs: 500, planHash: p.planHash }, { expectedDraftVersion: 3 }), 'STALE_DRAFT');
  });
});
