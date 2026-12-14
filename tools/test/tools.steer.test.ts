import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import * as contract from '../../neural/src/steer.ts';
import type { Step, StepCandidate, StepInputs, SteerTrack } from '../../neural/src/steer.ts';
import { JsonFileStore } from '../src/json-file-store.ts';
import * as copy from '../src/steer.ts';
import type { StepCandidateSchema, StepInputsSchema, StepSchema, SteerTrackSchema } from '../src/steer.ts';
import { REGISTRY, STEER_TOOLS, callTool, type ToolResult } from '../src/index.ts';
import { film } from './helpers';

// The tools' schemas are the argument-side copy of the steer contract: the two must say the same, or this file does not compile.
type DeepReadonly<T> = T extends readonly (infer U)[] ? readonly DeepReadonly<U>[] : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const contractHolds: [
  Same<DeepReadonly<z.infer<typeof StepInputsSchema>>, DeepReadonly<StepInputs>>,
  Same<DeepReadonly<z.infer<typeof StepCandidateSchema>>, DeepReadonly<StepCandidate>>,
  Same<DeepReadonly<z.infer<typeof StepSchema>>, DeepReadonly<Step>>,
  Same<DeepReadonly<z.infer<typeof SteerTrackSchema>>, DeepReadonly<SteerTrack>>,
] = [true, true, true, true];

const H = (s: string): string => createHash('sha256').update(s).digest('hex');
const PACK_HASH = H('the control pack');
const STRETCHES = contract.stepPlaces(81, 16).map((places, k) => ({ places, pack: H(`stretch ${k}`) }));
const SETTINGS = { model: 'wan', prompt: 'the miniature at dusk' };

const trial = (s: Pick<Step, 'id' | 'inputs'>, id: string, shape: number, seam: number | null, over: { model?: string } = {}): StepCandidate => {
  const inputs = { ...s.inputs, ...(over.model !== undefined ? { model: over.model } : {}) };
  const gates = {
    shape: { status: shape >= 0.65 ? 'PASS' as const : 'FAIL' as const, frames: 17, bar: 0.65, ownMargin: 0.1, failedFrames: 0, failedFramesRelative: 0, worstCorrelation: shape, worstFrame: 0, medianCorrelation: shape, reads: 'depth+masks' as const },
    seam: seam === null ? null : { status: seam <= 3 ? 'PASS' as const : 'FAIL' as const, meanAbs: seam, bigShare: 0, maxAbs: seam * 3 },
    flicker: { status: 'SKIP' as const, windows: 0, flickeringWindows: 0, strongestLevels: 0, pops: 0 },
  };
  return { id, seed: Number(id.replace(/\D/g, '')) || 1, model: inputs.model, run: `steps/${s.id}/${id}/frames`, frames: 17, lastSha256: H(`${s.id} ${contract.stepInputsHashOf(inputs)} ${id}`), inputs, inputsHash: contract.stepInputsHashOf(inputs), gates, score: contract.scoreOf(gates) };
};

describe('the schemas and the contract', () => {
  it('say the same (checked by the compiler)', () => {
    expect(contractHolds).toEqual([true, true, true, true]);
  });

  it('the tools\' copy of the pure functions answers as the contract\'s on the same tracks', () => {
    let steps = contract.planSteps(STRETCHES, SETTINGS);
    const tracks: Step[][] = [steps];
    for (let k = 0; k < 3; k += 1) {
      const s = steps[k]!;
      const cs = [trial(s, 's1', 0.7, k === 0 ? null : 2), trial(s, 's2', 0.8, k === 0 ? null : 9), trial(s, 's3', 0.4, k === 0 ? null : 1)];
      const withTrials = { ...s, candidates: cs };
      const pick = contract.gatePick(withTrials, contract.DEFAULT_FLOOR);
      expect(copy.gatePick(withTrials, copy.DEFAULT_FLOOR)).toEqual(pick);
      expect(copy.gatePick(withTrials, null)).toEqual(contract.gatePick(withTrials, null));
      steps = contract.planSteps(STRETCHES, SETTINGS, steps.map((x) => (x.id === s.id ? { ...withTrials, picked: { id: pick.id!, by: 'gate' as const }, locked: cs.find((c) => c.id === pick.id)!.lastSha256 } : x)));
      tracks.push(steps);
    }
    tracks.push(contract.planSteps(STRETCHES, SETTINGS, contract.withSettings(steps, 'step-2', { prompt: 'noon' })));
    tracks.push(contract.planSteps(STRETCHES.map((s, k) => (k === 0 ? { ...s, pack: H('drawn again') } : s)), SETTINGS, steps));
    for (const t of tracks) {
      expect(copy.planSteps(STRETCHES, SETTINGS, t)).toEqual(contract.planSteps(STRETCHES, SETTINGS, t));
      expect(copy.staleSteps(steps, t)).toEqual(contract.staleSteps(steps, t));
      expect(copy.withSettings(t, 'step-3', { model: 'other' })).toEqual(contract.withSettings(t, 'step-3', { model: 'other' }));
      for (const s of t) {
        expect(copy.stepInputsHashOf(s.inputs)).toBe(contract.stepInputsHashOf(s.inputs));
        expect(copy.lockOf(s)).toBe(contract.lockOf(s));
        expect(copy.whyNotStep(s)).toEqual(contract.whyNotStep(s));
        expect(copy.stepState(s, copy.DEFAULT_FLOOR)).toEqual(contract.stepState(s, contract.DEFAULT_FLOOR));
        for (const c of s.candidates) expect(copy.scoreOf(c.gates)).toBe(contract.scoreOf(c.gates));
      }
    }
  });
});

// -- the tools ----------------------------------------------------------------------------------------------------------------------

// the registry has the neural tools (the control pack is attached with them) and the steer tools
const registry = REGISTRY;

let dir: string;
let store: JsonFileStore;
const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => (await callTool(registry, name, args, { store, actor: 'test' })).result;
const write = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
  const preview = await call(name, args);
  if (preview.success !== true || preview['preview'] !== true) return preview;
  return call(name, { ...args, apply: true, planHash: preview['planHash'] });
};
const track = async (id = 's01'): Promise<SteerTrack> => ((await store.read()).spec.scenes.find((s) => s.id === id) as unknown as { steer: SteerTrack }).steer;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mml-steer-tools-'));
  store = new JsonFileStore(join(dir, 'film.json'));
  await store.reset(film());
  await write('studio_neural_attach', { scene: 's01', pass: 'p1', adapter: 'fake', controlPack: { id: 'city-pack', kind: 'data', title: 'The miniature flight', src: 'packs/city-s1', sha256: PACK_HASH } });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const START = { controlPack: 'city-pack', pack: PACK_HASH, stepFrames: 16, trials: 3, floor: contract.DEFAULT_FLOOR, ...SETTINGS, stretches: STRETCHES };
const first = contract.planSteps(STRETCHES, SETTINGS)[0]!;

/** Steps 1 and 2 by the gates: s2 is the best of each that clears the floor. */
async function two(): Promise<void> {
  expect(await write('studio_steer_step', { scene: 's01', step: 'step-1', start: START, trials: [trial(first, 's1', 0.6, null), trial(first, 's2', 0.7, null), trial(first, 's3', 0.4, null)] })).toMatchObject({ success: true });
  const s2 = (await track()).steps[1]!;
  expect(s2.inputs.start).toBe((await track()).steps[0]!.locked);
  expect(await write('studio_steer_step', { scene: 's01', step: 'step-2', trials: [trial(s2, 's1', 0.6, 2), trial(s2, 's2', 0.75, 3), trial(s2, 's3', 0.9, 8)] })).toMatchObject({ success: true });
}

describe('studio_steer_step', () => {
  it('starts the clip on the control pack, and the gates lock the best trial that clears the floor', async () => {
    expect(await call('studio_steer_step', { scene: 's01', step: 'step-1', trials: [trial(first, 's1', 0.7, null)] })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_steer_step', { scene: 's01', step: 'step-1', start: { ...START, pack: H('other') }, trials: [trial(first, 's1', 0.7, null)] })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    await two();
    const t = await track();
    expect(t.steps.map((s) => s.picked)).toEqual([{ id: 's2', by: 'gate' }, { id: 's2', by: 'gate' }, undefined, undefined, undefined]);
    expect(t.steps.map((s) => contract.stepState(s, t.floor).state)).toEqual(['locked', 'locked', 'ready', 'waiting', 'waiting']);
    expect(contract.steerProblems(t)).toEqual([]);
    expect(await call('studio_steer_step', { scene: 's01', step: 'step-4', trials: [trial(t.steps[3]!, 's1', 0.7, 1)] })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_steer_step', { scene: 's01', step: 'step-2', trials: [trial(t.steps[1]!, 's1', 0.7, 1)] })).toMatchObject({ success: false, code: 'ID_TAKEN' });
  });

  it('leaves the step open with why when no trial clears the floor; refuses trials made on another start frame or with a forged score', async () => {
    await two();
    const s3 = (await track()).steps[2]!;
    const r = await write('studio_steer_step', { scene: 's01', step: 'step-3', trials: [trial(s3, 's1', 0.3, 1), trial(s3, 's2', 0.7, 12)] });
    expect(r.message).toMatch(/Step step-3 of scene s01 has 2 more trials; open \(s1: shape median 0\.3 under 0\.5; s2: seam 12 levels over 6\)/);
    const elsewhere = trial({ id: 'step-3', inputs: { ...s3.inputs, start: H('another frame') } }, 's3', 0.9, 1);
    expect((await call('studio_steer_step', { scene: 's01', step: 'step-3', trials: [elsewhere] })).message).toMatch(/made on other inputs than step step-3 has now \(it starts on another frame .*\): they are stale/);
    const forged = { ...trial(s3, 's4', 0.9, 1), score: 2 };
    expect((await call('studio_steer_step', { scene: 's01', step: 'step-3', trials: [forged] })).message).toMatch(/its score is not the gates'/);
  });

  it('a new prompt at step 2 becomes the step\'s and every later step\'s; the steps after it lose their lock', async () => {
    await two();
    const s2 = (await track()).steps[1]!;
    const s3 = (await track()).steps[2]!;
    await write('studio_steer_step', { scene: 's01', step: 'step-3', trials: [trial(s3, 's1', 0.8, 1)] });
    const moved = trial({ id: 'step-2', inputs: { ...s2.inputs, prompt: 'noon' } }, 's4', 0.95, 1);
    const r = await write('studio_steer_step', { scene: 's01', step: 'step-2', trials: [moved] });
    expect(r).toMatchObject({ success: true });
    expect((r['stale'] as { id: string }[]).map((s) => s.id)).toEqual(['step-2', 'step-3']);
    const t = await track();
    expect(t.steps.map((s) => s.inputs.prompt)).toEqual(['the miniature at dusk', 'noon', 'noon', 'noon', 'noon']);
    expect(t.steps[1]!.picked).toEqual({ id: 's4', by: 'gate' });
    expect(t.steps.map((s) => contract.stepState(s, t.floor).state)).toEqual(['locked', 'locked', 'stale', 'waiting', 'waiting']);
  });
});

describe('studio_steer_pick', () => {
  it('a person\'s pick over the gates locks the step and takes the lock off the steps after it; the preview says so', async () => {
    await two();
    const s3 = (await track()).steps[2]!;
    await write('studio_steer_step', { scene: 's01', step: 'step-3', trials: [trial(s3, 's1', 0.8, 1)] });
    const preview = await call('studio_steer_pick', { scene: 's01', step: 'step-2', trial: 's3' });
    expect(preview).toMatchObject({ success: true, preview: true });
    expect((preview['stale'] as { id: string }[]).map((s) => s.id)).toEqual(['step-3']);
    const done = await call('studio_steer_pick', { scene: 's01', step: 'step-2', trial: 's3', apply: true, planHash: preview['planHash'] });
    expect(done.message).toMatch(/Step step-2 of scene s01 is locked on s3 by hand; stale now: step-3 \(it starts on another frame/);
    const t = await track();
    expect(t.steps[1]!.picked).toEqual({ id: 's3', by: 'human' });
    expect(t.steps.map((s) => contract.stepState(s, t.floor).state)).toEqual(['locked', 'locked', 'stale', 'waiting', 'waiting']);
    expect(await call('studio_steer_pick', { scene: 's01', step: 'step-3', trial: 's1' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_steer_pick', { scene: 's01', step: 'step-2', trial: 'zz' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await call('studio_steer_pick', { scene: 's01', step: 'step-5', trial: 's1' })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    // more trials on a step locked by hand keep the person's pick
    const s2 = (await track()).steps[1]!;
    await write('studio_steer_step', { scene: 's01', step: 'step-2', trials: [trial(s2, 's9', 0.99, 0)] });
    expect((await track()).steps[1]!.picked).toEqual({ id: 's3', by: 'human' });
  });
});

describe('studio_steer_get', () => {
  it('reads every step with its state and why', async () => {
    await two();
    await write('studio_steer_pick', { scene: 's01', step: 'step-1', trial: 's1' });
    const r = await call('studio_steer_get', {});
    expect(r.message).toMatch(/^5 steps \(1 locked, 1 of them by hand\) on 1 scene, draft version \d+\.$/);
    const s = (r['scenes'] as { id: string; steps: { id: string; state: string; reasons: string[] }[] }[])[0]!;
    expect(s.steps.map((x) => x.state)).toEqual(['locked', 'stale', 'waiting', 'waiting', 'waiting']);
    expect(await call('studio_steer_get', { scene: 'zz' })).toMatchObject({ success: false, code: 'SCENE_UNKNOWN' });
    expect((await call('studio_steer_get', { scene: 's02' })).message).toMatch(/^0 steps/);
  });
});

describe('the steer tools in the catalogue', () => {
  it('are in the registry, once each, and the package exports them', () => {
    const names = REGISTRY.tools.map((t) => t.name);
    expect(STEER_TOOLS.map((t) => t.name)).toEqual(['studio_steer_step', 'studio_steer_pick', 'studio_steer_get']);
    for (const t of STEER_TOOLS) expect(names.filter((n) => n === t.name), t.name).toHaveLength(1);
    expect(REGISTRY.get('studio_steer_get')!.write).toBe(false);
  });
});
