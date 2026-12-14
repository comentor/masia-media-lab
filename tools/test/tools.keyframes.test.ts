import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { FilmSpecSchema, hasErrors, validate, type CandidateSchema, type KeyframeSchema, type KeyframeTrackSchema, type SegmentInputsSchema, type SegmentRunSchema, type SegmentSchema } from '@masia-media-lab/spec';
import * as contract from '../../neural/src/keyframes.ts';
import type { Candidate, Keyframe, KeyframeTrack, Segment, SegmentInputs, SegmentRun } from '../../neural/src/keyframes.ts';
import { JsonFileStore } from '../src/json-file-store.ts';
import * as copy from '../src/keyframes.ts';
import { KEYFRAME_TOOLS } from '../src/keyframes.ts';
import { REGISTRY, callTool, type ToolResult } from '../src/index.ts';
import { film, seedScene } from './helpers';

// The keyframes command reads the film's schema (re-exported by neural/src/keyframes.ts): the two must say the same, or this file does not compile.
type DeepReadonly<T> = T extends readonly (infer U)[] ? readonly DeepReadonly<U>[] : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const contractHolds: [
  Same<DeepReadonly<z.infer<typeof CandidateSchema>>, DeepReadonly<Candidate>>,
  Same<DeepReadonly<z.infer<typeof KeyframeSchema>>, DeepReadonly<Keyframe>>,
  Same<DeepReadonly<z.infer<typeof SegmentInputsSchema>>, DeepReadonly<SegmentInputs>>,
  Same<DeepReadonly<z.infer<typeof SegmentRunSchema>>, DeepReadonly<SegmentRun>>,
  Same<DeepReadonly<z.infer<typeof SegmentSchema>>, DeepReadonly<Segment>>,
  Same<DeepReadonly<z.infer<typeof KeyframeTrackSchema>>, DeepReadonly<KeyframeTrack>>,
] = [true, true, true, true, true, true];

const H = (s: string): string => createHash('sha256').update(s).digest('hex');
const PACK_HASH = H('the control pack');
const candidate = (k: string, id: string, failed = false): Candidate => ({
  id, image: `candidates/${k}/${id}.png`, sha256: H(`${k} ${id}`), model: 'fake-image', seed: 1, prompt: '',
  gates: { shape: failed ? { status: 'FAIL', correlation: 0.31, bar: 0.65, own: 0.95, reads: 'masks' } : { status: 'PASS', correlation: 0.97, bar: 0.65, own: 0.98, reads: 'masks' } },
});
const runOf = (s: Pick<Segment, 'id' | 'inputs'>, id: string, over: { seamLast?: 'PASS' | 'FAIL'; model?: string } = {}): SegmentRun => {
  const inputs = { ...s.inputs, ...(over.model !== undefined ? { model: over.model } : {}) };
  return {
    id, model: inputs.model, seed: 1, video: `segments/${s.id}/${id}/frames/`, frames: 17, inputs, inputsHash: contract.inputsHashOf(inputs),
    gates: {
      shape: { status: 'PASS', frames: 17, bar: 0.65, ownMargin: 0.1, failedFrames: 0, failedFramesRelative: 0, worstCorrelation: 0.9, worstFrame: 0, medianCorrelation: 0.95, reads: 'masks' },
      seam: { first: { status: 'PASS', meanAbs: 1, bigShare: 0, maxAbs: 2 }, last: over.seamLast === 'FAIL' ? { status: 'FAIL', meanAbs: 4.04, bigShare: 0.0125, maxAbs: 243 } : { status: 'PASS', meanAbs: 1, bigShare: 0, maxAbs: 2 } },
    },
  };
};

describe('the schemas and the contract', () => {
  it('say the same (checked by the compiler)', () => {
    expect(contractHolds).toEqual([true, true, true, true, true, true]);
  });

  it('the tools\' copy of the pure functions answers as the contract\'s on the same tracks', () => {
    const kf = (k: number, approved?: string): Keyframe => ({
      id: `kf-${k}`, tMs: k * 1000, control: { pack: PACK_HASH, frame: k * 16, sha256: H(`frame ${k}`) }, candidates: [candidate(`kf-${k}`, 'a'), candidate(`kf-${k}`, 'b')],
      ...(approved ? { approved, approvedSha256: H(`kf-${k} ${approved}`) } : {}),
    });
    const settings = { model: 'fake-ends', prompt: 'dusk' };
    const all = [0, 1, 2, 3].map((k) => kf(k, 'a'));
    const planned = contract.planSegments(all, settings).map((s, i) => (i < 2 ? { ...s, runs: [runOf(s, 'take-1', i === 1 ? { seamLast: 'FAIL' } : {})], pick: 'take-1' } : s));
    const variants: Keyframe[][] = [all, all.map((k, i) => (i === 1 ? kf(1, 'b') : k)), all.map((k, i) => (i === 2 ? kf(2) : k)), [kf(2, 'a'), kf(0, 'a'), { ...kf(1, 'a'), control: { ...kf(1).control, pack: H('another pack') } }]];
    for (const keyframes of variants) {
      const a = contract.planSegments(keyframes, settings, planned);
      expect(copy.planSegments(keyframes, settings, planned)).toEqual(a);
      expect(copy.staleSegments(planned, a)).toEqual(contract.staleSegments(planned, a));
      for (const s of a) {
        expect(copy.inputsHashOf(s.inputs)).toBe(contract.inputsHashOf(s.inputs));
        expect(copy.canRun(s)).toBe(contract.canRun(s));
        expect(copy.whyNotRun(s)).toEqual(contract.whyNotRun(s));
        expect(copy.segmentState(s)).toEqual(contract.segmentState(s));
      }
    }
    const moved = { ...planned[0]!, inputs: { ...planned[0]!.inputs, model: 'another', prompt: 'noon' } };
    const b = contract.planSegments(all, settings, [moved, ...planned.slice(1)]);
    expect(copy.staleSegments(planned, b)).toEqual(contract.staleSegments(planned, b));
    expect(copy.runStale(b[0]!, planned[0]!.runs[0]!)).toEqual(contract.runStale(b[0]!, planned[0]!.runs[0]!));
  });
});

// -- the tools ----------------------------------------------------------------------------------------------------------------------

const registry = REGISTRY;

let dir: string;
let store: JsonFileStore;
const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => (await callTool(registry, name, args, { store, actor: 'test' })).result;
const write = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
  const preview = await call(name, args);
  if (preview.success !== true || preview['preview'] !== true) return preview;
  return call(name, { ...args, apply: true, planHash: preview['planHash'] });
};
const track = async (id = 's01'): Promise<KeyframeTrack> => ((await store.read()).spec.scenes.find((s) => s.id === id) as unknown as { keyframes: KeyframeTrack }).keyframes;
const version = async (): Promise<number> => (await store.read()).version;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mml-keyframe-tools-'));
  store = new JsonFileStore(join(dir, 'film.json'));
  await store.reset(film());
  await write('studio_neural_attach', { scene: 's01', pass: 'p1', adapter: 'fake-ends', controlPack: { id: 'city-pack', kind: 'data', title: 'The miniature flight', src: 'packs/city-s1', sha256: PACK_HASH } });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const DUR = seedScene('s01').durMs;
const TIMES = [0, Math.round(DUR / 3), Math.round((2 * DUR) / 3), DUR];
const control = (i: number): Record<string, unknown> => ({ pack: PACK_HASH, frame: i * 8, sha256: H(`frame ${i}`) });
/** Four keyframes on s01, two candidates each (b failed the shape gate on the last one). */
async function four(): Promise<void> {
  for (const [i, tMs] of TIMES.entries()) {
    expect(await write('studio_keyframe_add', { scene: 's01', keyframe: { tMs, control: control(i) }, ...(i === 0 ? { controlPack: 'city-pack', model: 'fake-ends', prompt: 'the miniature at dusk' } : {}) })).toMatchObject({ success: true });
    const k = `kf-${tMs}`;
    expect(await write('studio_keyframe_propose', { scene: 's01', keyframe: k, candidates: [candidate(k, 'a'), candidate(k, 'b', i === 3)] })).toMatchObject({ success: true });
  }
}
const approveAll = async (): Promise<void> => {
  for (const tMs of TIMES) expect(await write('studio_keyframe_approve', { scene: 's01', keyframe: `kf-${tMs}`, candidate: 'a' })).toMatchObject({ success: true });
};
const segIds = TIMES.slice(1).map((t, i) => `kf-${TIMES[i]}_kf-${t}`);

describe('studio_keyframe_add', () => {
  it('starts the track on the control pack and plans a segment between neighbours', async () => {
    expect(await call('studio_keyframe_add', { scene: 's01', keyframe: { tMs: 0, control: control(0) } })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_keyframe_add', { scene: 's01', keyframe: { tMs: 0, control: control(0) }, controlPack: 'nope' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_keyframe_add', { scene: 's01', keyframe: { tMs: 0, control: { ...control(0), pack: H('other') } }, controlPack: 'city-pack' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    await four();
    const t = await track();
    expect(t).toMatchObject({ controlPack: 'city-pack', model: 'fake-ends', prompt: 'the miniature at dusk' });
    expect(t.keyframes.map((k) => k.id)).toEqual(TIMES.map((x) => `kf-${x}`));
    expect(t.segments.map((s) => s.id)).toEqual(segIds);
    expect(t.segments.every((s) => contract.segmentState(s).state === 'waiting')).toBe(true);
    expect(await call('studio_keyframe_add', { scene: 's01', keyframe: { tMs: TIMES[1], control: control(5) } })).toMatchObject({ success: false, code: 'ID_TAKEN' });
    expect(await call('studio_keyframe_add', { scene: 's01', keyframe: { tMs: DUR + 1, control: control(5) } })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_keyframe_add', { scene: 'zz', keyframe: { tMs: 0, control: control(0) } })).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
  });
});

describe('studio_keyframe_approve', () => {
  it('locks the approval to the picture\'s sha256, and refuses a candidate that failed the shape gate', async () => {
    await four();
    const last = `kf-${DUR}`;
    expect(await call('studio_keyframe_approve', { scene: 's01', keyframe: last, candidate: 'b' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_keyframe_approve', { scene: 's01', keyframe: last, candidate: 'zz' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    await approveAll();
    const t = await track();
    expect(t.keyframes.map((k) => k.approvedSha256)).toEqual(TIMES.map((x) => H(`kf-${x} a`)));
    expect(t.segments.map((s) => [s.inputs.from, s.inputs.to])).toEqual(segIds.map((_, i) => [H(`kf-${TIMES[i]} a`), H(`kf-${TIMES[i + 1]} a`)]));
    expect(t.segments.every((s) => contract.segmentState(s).state === 'ready')).toBe(true);
  });

  it('approving another picture makes exactly the two segments that touch the keyframe stale; the preview says so', async () => {
    await four();
    await approveAll();
    for (const s of (await track()).segments) await write('studio_segment_run', { scene: 's01', segment: s.id, run: runOf(s, 'take-1') });
    const before = await track();
    expect(before.segments.map((s) => contract.segmentState(s).state)).toEqual(['current', 'current', 'current']);
    const preview = await call('studio_keyframe_approve', { scene: 's01', keyframe: `kf-${TIMES[1]}`, candidate: 'b' });
    expect(preview).toMatchObject({ success: true, preview: true });
    expect((preview['stale'] as { id: string }[]).map((s) => s.id)).toEqual(segIds.slice(0, 2));
    const done = await call('studio_keyframe_approve', { scene: 's01', keyframe: `kf-${TIMES[1]}`, candidate: 'b', apply: true, planHash: preview['planHash'] });
    expect(done.message).toMatch(new RegExp(`stale now: ${segIds[0]} \\(kf-${TIMES[1]}: the approved image changed`));
    const after = await track();
    expect(after.segments.map((s) => contract.segmentState(s).state)).toEqual(['stale', 'stale', 'current']);
    expect(after.segments[2]!.inputsHash).toBe(before.segments[2]!.inputsHash);
    expect(after.segments.map((s) => s.inputsHash === before.segments.find((b) => b.id === s.id)!.inputsHash)).toEqual([false, false, true]);
  });
});

describe('studio_segment_run', () => {
  it('refuses a run until both ends are approved, and a run made on other ends', async () => {
    await four();
    const s0 = (await track()).segments[0]!;
    const r = await call('studio_segment_run', { scene: 's01', segment: s0.id, run: runOf(s0, 'take-1') });
    expect(r).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(r.message).toMatch(new RegExp(`Segment ${s0.id} cannot run: kf-0 is not approved; kf-${TIMES[1]} is not approved`));
    await approveAll();
    const s = (await track()).segments[0]!;
    expect((await call('studio_segment_run', { scene: 's01', segment: s.id, run: runOf(s0, 'take-1') })).message).toMatch(/was made on other inputs .* it is stale/);
    const forged = { ...runOf(s, 'take-1'), inputsHash: H('not it') };
    expect((await call('studio_segment_run', { scene: 's01', segment: s.id, run: forged })).message).toMatch(/its inputsHash is not the hash of its inputs/);
    expect(await version()).toBe(1 + 4 * 2 + 4);
  });

  it('picks a run that passed, keeps the pick on one that failed a seam, and a new model makes the earlier runs stale', async () => {
    await four();
    await approveAll();
    const s = (await track()).segments[0]!;
    expect(await write('studio_segment_run', { scene: 's01', segment: s.id, run: runOf(s, 'take-1') })).toMatchObject({ success: true });
    const failed = await write('studio_segment_run', { scene: 's01', segment: s.id, run: runOf(s, 'take-2', { seamLast: 'FAIL' }) });
    expect(failed.message).toMatch(/take-2 .* failed a check\); the segment is current/);
    expect((await track()).segments[0]!.pick).toBe('take-1');
    expect(await call('studio_segment_run', { scene: 's01', segment: s.id, run: runOf(s, 'take-1') })).toMatchObject({ success: false, code: 'ID_TAKEN' });
    expect(await call('studio_segment_run', { scene: 's01', segment: s.id, run: runOf(s, 'take-3', { seamLast: 'FAIL' }), pick: true })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    const other = await write('studio_segment_run', { scene: 's01', segment: s.id, run: runOf(s, 'take-4', { model: 'another-model' }) });
    expect(other).toMatchObject({ success: true, stale: [{ id: s.id, reasons: ['the model changed (fake-ends -> another-model)'] }] });
    const seg = (await track()).segments[0]!;
    expect(seg.pick).toBe('take-4');
    expect(seg.runs.map((x) => contract.runStale(seg, x).length > 0)).toEqual([true, true, false]);
    expect(contract.segmentState(seg).state).toBe('current');
  });
});

describe('studio_keyframe_propose', () => {
  it('refuses candidates for an approved keyframe unless reopened, which drops the approval', async () => {
    await four();
    await approveAll();
    const k = `kf-${TIMES[2]}`;
    expect(await call('studio_keyframe_propose', { scene: 's01', keyframe: k, candidates: [candidate(k, 'c')] })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_keyframe_propose', { scene: 's01', keyframe: k, candidates: [candidate(k, 'a')], reopen: true })).toMatchObject({ success: false, code: 'ID_TAKEN' });
    const r = await write('studio_keyframe_propose', { scene: 's01', keyframe: k, candidates: [candidate(k, 'c')], reopen: true });
    expect((r['stale'] as { id: string }[]).map((s) => s.id)).toEqual(segIds.slice(1, 3));
    const kf = (await track()).keyframes[2]!;
    expect(kf.approved).toBeUndefined();
    expect(kf.candidates.map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('studio_keyframes_get', () => {
  it('reads every keyframe and segment with its state and why', async () => {
    await four();
    await approveAll();
    await write('studio_keyframe_approve', { scene: 's01', keyframe: `kf-${TIMES[1]}`, candidate: 'b' });
    const r = await call('studio_keyframes_get', {});
    expect(r.message).toBe('4 keyframes (4 approved) and 3 segments (0 current) on 1 scene, draft version 14.');
    const s = (r['scenes'] as { id: string; segments: { id: string; state: string; reasons: string[] }[] }[])[0]!;
    expect(s.id).toBe('s01');
    expect(s.segments.map((x) => x.state)).toEqual(['ready', 'ready', 'ready']);
    expect(await call('studio_keyframes_get', { scene: 'zz' })).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
    expect((await call('studio_keyframes_get', { scene: 's02' })).message).toMatch(/^0 keyframes/);
  });
});

describe('the keyframes in the film', () => {
  it('are in the registry, once each', () => {
    const names = REGISTRY.tools.map((t) => t.name);
    for (const t of KEYFRAME_TOOLS) expect(names.filter((n) => n === t.name), t.name).toHaveLength(1);
  });

  it('go through the film file and back as they were, and the film stays valid', async () => {
    await four();
    await approveAll();
    for (const s of (await track()).segments) await write('studio_segment_run', { scene: 's01', segment: s.id, run: runOf(s, 'take-1') });
    const { spec } = await store.read();
    const back = FilmSpecSchema.parse(JSON.parse(JSON.stringify(spec)));
    expect(back).toEqual(spec);
    expect(back.scenes[0]!.keyframes!.segments.map((s) => s.pick)).toEqual(['take-1', 'take-1', 'take-1']);
    expect(hasErrors(validate(back))).toBe(false);
    // a reopened store reads the same track
    expect((await new JsonFileStore(join(dir, 'film.json')).read()).spec.scenes[0]!.keyframes).toEqual(spec.scenes[0]!.keyframes);
  });

  it('are what studio_frame_scene_read gives back for the scene, and only for a scene that has them', async () => {
    await four();
    const read = await call('studio_frame_scene_read', { scene: 's01' });
    expect(read['keyframes']).toEqual(await track());
    expect('keyframes' in (await call('studio_frame_scene_read', { scene: 's02' }))).toBe(false);
  });
});
