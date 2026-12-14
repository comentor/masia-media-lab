/**
 * Steering a clip step by step (STEER.md), with no model and no GPU: the pure contract on a track built here (a change at step k makes k and
 * every step after it stale and keeps the steps before; the gates pick the best trial that clears the floor, or none, with why), then a
 * board on three drawn discs end to end with the fake model (N trials a step, one of them drawn off its shapes; each step starts on the
 * locked frame; a person's pick over the gates; stitch), the drift read step by step, its record and table, a record the table cannot
 * read (named, never skipped), the README's table against the published records, the graph that starts the 14B WAN on a frame, and the
 * `steer` command.
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { platformOf, pngFilesOf, thresholdsHash, type GitRunner } from '@masia-media-lab/gates';
import { adapterOf } from '../src/adapter.ts';
import { ltxFramesOf, LTX_FRAMES } from '../src/adapters/replicate.ts';
import { discsPack } from '../src/keyframes-demo.ts';
import { readControlPack, writeControlPack } from '../src/pack.ts';
import { runPass } from '../src/pass.ts';
import { driftOf, pickSteer, planSteer, readSteer, runSteerStep, steerStatusOf, stitchSteer, stretchHash } from '../src/steer-board.ts';
import { steerMain } from '../src/steer-cli.ts';
import { STEER_TABLE_END, STEER_TABLE_START, steerRecordOf, steerRecordProblems, steerRecords, steerTable, type SteerRecord } from '../src/steer-drift.ts';
import {
  DEFAULT_FLOOR, gatePick, lockOf, nextStep, planSteps, scoreOf, staleSteps, steerProblems, stepPlaces, stepState, withSettings,
  type Step, type StepCandidate, type SteerTrack,
} from '../src/steer.ts';
import { loadWorkflow, restyleGraph, withStartFrame } from '../src/workflow.ts';

const H = (s: string | Uint8Array): string => createHash('sha256').update(s).digest('hex');

// -- the contract, on a track built here ---------------------------------------------------------------------------------------------

const SETTINGS = { model: 'fake', prompt: 'discs at dusk' };
const stretches = stepPlaces(81, 16).map((places, k) => ({ places, pack: H(`stretch ${k}`) }));
const trial = (s: Step, id: string, shape: number, seam: number | null, flicker: 'PASS' | 'FAIL' | 'SKIP' = 'SKIP'): StepCandidate => {
  const gates = {
    shape: { status: shape >= 0.65 ? 'PASS' as const : 'FAIL' as const, frames: 17, bar: 0.65, ownMargin: 0.1, failedFrames: 0, failedFramesRelative: 0, worstCorrelation: shape, worstFrame: 0, medianCorrelation: shape, reads: 'masks' as const },
    seam: seam === null ? null : { status: seam <= 3 ? 'PASS' as const : 'FAIL' as const, meanAbs: seam, bigShare: 0, maxAbs: seam * 2 },
    flicker: { status: flicker, windows: 0, flickeringWindows: 0, strongestLevels: 0, pops: 0 },
  };
  return { id, seed: Number(id.replace(/\D/g, '')) || 1, model: s.inputs.model, run: `steps/${s.id}/${id}/frames`, frames: 17, lastSha256: H(`${s.id} ${s.inputsHash} ${id}`), inputs: s.inputs, inputsHash: s.inputsHash, gates, score: scoreOf(gates) };
};
/** Every step locked on its trial s1, one step at a time (each next step's inputs depend on the lock before). */
function lockedTrack(): SteerTrack {
  let steps = planSteps(stretches, SETTINGS);
  for (let k = 0; k < steps.length; k += 1) {
    const s = steps[k]!;
    const c = trial(s, 's1', 0.8, k === 0 ? null : 1);
    steps = planSteps(stretches, SETTINGS, steps.map((x, i) => (i === k ? { ...x, candidates: [c], picked: { id: 's1', by: 'gate' as const }, locked: c.lastSha256 } : x)));
  }
  return { controlPack: 'control-pack', ...SETTINGS, stepFrames: 16, trials: 1, floor: DEFAULT_FLOOR, steps };
}

describe('the steer contract', () => {
  it('cuts a clip into steps that share their end frames; the last may be shorter', () => {
    expect(stepPlaces(81, 16)).toEqual([[0, 16], [16, 32], [32, 48], [48, 64], [64, 80]]);
    expect(stepPlaces(10, 4)).toEqual([[0, 4], [4, 8], [8, 9]]);
    expect(() => stepPlaces(1, 4)).toThrow(/two frames or more/);
  });

  it('starts the first step on the pack and every next one on the lock before it; a step with no lock before it waits', () => {
    const steps = planSteps(stretches, SETTINGS);
    expect(steps.map((s) => s.inputs.start)).toEqual([null, null, null, null, null]);
    expect(steps.map((s) => stepState(s, DEFAULT_FLOOR).state)).toEqual(['ready', 'waiting', 'waiting', 'waiting', 'waiting']);
    const t = lockedTrack();
    expect(steerProblems(t)).toEqual([]);
    expect(t.steps.slice(1).map((s) => s.inputs.start)).toEqual(t.steps.slice(0, -1).map((s) => s.locked));
    expect(t.steps.map((s) => stepState(s, t.floor).state)).toEqual(['locked', 'locked', 'locked', 'locked', 'locked']);
    expect(nextStep(t)).toBeUndefined();
  });

  it('a new prompt at step 3 makes steps 3, 4 and 5 stale and keeps 1 and 2', () => {
    const t = lockedTrack();
    const changed = withSettings(t.steps, 'step-3', { prompt: 'discs at noon' });
    const after = planSteps(stretches, t, changed);
    expect(after.slice(0, 2).map((s) => s.inputsHash)).toEqual(t.steps.slice(0, 2).map((s) => s.inputsHash));
    expect(after.map((s) => lockOf(s) !== null)).toEqual([true, true, false, false, false]);
    const stale = staleSteps(t.steps, after);
    expect(stale.map((s) => s.id)).toEqual(['step-3', 'step-4', 'step-5']);
    expect(stale[0]!.reasons).toEqual(['the prompt changed']);
    expect(stale[1]!.reasons).toEqual(['the step before is no longer locked', 'the prompt changed']);
    expect(after.map((s) => stepState(s, t.floor).state)).toEqual(['locked', 'locked', 'stale', 'waiting', 'waiting']);
    expect(nextStep({ ...t, steps: after })!.id).toBe('step-3');
  });

  it('a change of the pack under step 2 makes 2 and every step after it stale; another model at step 4 only 4 and 5', () => {
    const t = lockedTrack();
    const moved = stretches.map((s, k) => (k === 1 ? { ...s, pack: H('stretch 1, drawn again') } : s));
    const after = planSteps(moved, t, t.steps);
    expect(staleSteps(t.steps, after).map((s) => s.id)).toEqual(['step-2', 'step-3', 'step-4', 'step-5']);
    expect(staleSteps(t.steps, after)[0]!.reasons[0]).toMatch(/^the pack changed under it/);
    const other = planSteps(stretches, t, withSettings(t.steps, 'step-4', { model: 'another' }));
    expect(staleSteps(t.steps, other).map((s) => s.id)).toEqual(['step-4', 'step-5']);
  });

  it('the gates pick the best score that clears the floor; with no floor the best whatever it reached; none clear: none, with why', () => {
    const t = lockedTrack();
    const s = t.steps[1]!;
    const open: Step = { ...s, candidates: [trial(s, 's1', 0.7, 2), trial(s, 's2', 0.75, 9), trial(s, 's3', 0.72, 1), trial(s, 's4', 0.9, 1, 'FAIL')] };
    // s2 is over the seam floor and s4 failed the flicker gate; of the others s3 scores 0.71, s1 0.68
    expect(gatePick(open, DEFAULT_FLOOR)).toEqual({ id: 's3', reasons: [] });
    expect(scoreOf(open.candidates[3]!.gates)).toBe(0.79);
    expect(gatePick(open, null).id).toBe('s4');
    const low: Step = { ...s, candidates: [trial(s, 's1', 0.3, 1), trial(s, 's2', 0.6, 7)] };
    const none = gatePick(low, DEFAULT_FLOOR);
    expect(none.id).toBeNull();
    expect(none.reasons).toEqual(['s1: shape median 0.3 under 0.5', 's2: seam 7 levels over 6']);
    const tie: Step = { ...s, candidates: [trial(s, 's1', 0.7, 1), trial(s, 's2', 0.7, 1)] };
    expect(gatePick(tie, DEFAULT_FLOOR).id).toBe('s1');
  });

  it('says what is wrong with a track: a score not the gates\', a lock not the pick\'s last frame, a step that does not start where the one before ends', () => {
    const t = lockedTrack();
    const s2 = t.steps[1]!;
    const badScore = { ...t, steps: t.steps.map((s, i) => (i === 1 ? { ...s, candidates: [{ ...s2.candidates[0]!, score: 1 }] } : s)) };
    expect(steerProblems(badScore)).toContain('step-2, s1: its score is not the gates\' (0.79)');
    const badLock = { ...t, steps: t.steps.map((s, i) => (i === 1 ? { ...s, locked: H('another frame') } : s)) };
    expect(steerProblems(badLock)).toContain('step-2: locked is not the last frame of the pick');
    const gap = { ...t, steps: t.steps.map((s, i) => (i === 2 ? { ...s, inputs: { ...s.inputs, places: [33, 48] as const } } : s)) };
    expect(steerProblems(gap)).toContain('step-3 does not start where the step before ends');
  });
});

// -- a board on three discs, with the fake model --------------------------------------------------------------------------------------

let root: string;
let packDir: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mml-steer-'));
  packDir = join(root, 'pack');
  await writeControlPack(packDir, discsPack(17, 160, 88));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('a steered clip on three discs', () => {
  // 17 frames, steps of 4 new frames: places 0-4, 4-8, 8-12, 12-16. Seed 1 of every step is drawn 14 px off its shapes.
  const off = { shiftPx: 14, shiftSeeds: '1' };
  let dir: string;
  beforeAll(() => {
    dir = join(root, 'picked');
  });

  it('plans four steps, the stretch hashes are the pack\'s frames, and a model that does not say how it takes steps is refused', async () => {
    const { board } = await planSteer(dir, { pack: packDir, step: 4, trials: 3, prompt: 'discs' });
    expect(board.track.steps.map((s) => s.inputs.places)).toEqual([[0, 4], [4, 8], [8, 12], [12, 16]]);
    const pack = await readControlPack(packDir);
    expect(board.track.steps[1]!.inputs.pack).toBe(await stretchHash(pack, [4, 8]));
    expect(board.track.steps[1]!.inputs.pack).not.toBe(await stretchHash(pack, [8, 12]));
    expect(board.track.floor).toEqual(DEFAULT_FLOOR);
    await expect(runSteerStep(dir, { adapter: 'fake-ends' })).rejects.toThrow(/fake-ends does not say how it takes the steps/);
  });

  it('runs three trials a step; the gates never lock the trial drawn off its shapes; each step starts on the locked frame', async () => {
    for (let k = 0; k < 4; k += 1) {
      const r = await runSteerStep(dir, { adapter: 'fake', config: off });
      expect(r.trials.map((c) => c.seed)).toEqual([1, 2, 3]);
      expect(r.trials[0]!.gates.shape.medianCorrelation).toBeLessThan(r.trials[1]!.gates.shape.medianCorrelation);
      expect(r.picked).not.toBeNull();
      expect(r.picked).not.toBe('fake-s1');
      if (k > 0) for (const c of r.trials) expect(c.gates.seam!.meanAbs).toBe(0); // the fake starts on the frame it is given, byte for byte
    }
    const board = await readSteer(dir);
    for (let k = 1; k < 4; k += 1) {
      const s = board.track.steps[k]!;
      for (const c of s.candidates) {
        const first = (await pngFilesOf(join(dir, c.run)))[0]!;
        expect(H(await readFile(first))).toBe(board.track.steps[k - 1]!.locked);
      }
    }
    expect(steerStatusOf(board)).toMatch(/\| step-2 \| 4-8 \| fake \| 3 \| fake-s\d by gate: score .* \| locked \|/);
    await expect(runSteerStep(dir, { adapter: 'fake' })).rejects.toThrow(/every step is locked/);
  });

  it('stitches the locked steps to the clip\'s length, each shared frame once', async () => {
    const r = await stitchSteer(dir);
    expect(r).toMatchObject({ frames: 17, of: 17, complete: true });
    expect(r.steps.map((s) => s.by)).toEqual(['gate', 'gate', 'gate', 'gate']);
    const board = await readSteer(dir);
    const files = await pngFilesOf(join(r.dir, 'frames'));
    for (const [k, s] of board.track.steps.entries()) expect(H(await readFile(files[s.inputs.places[1]]!)), `step ${k + 1}`).toBe(s.locked);
  });

  it('a person\'s pick over the gates locks the step on it and takes the lock off every step after it; those run again on the new frame', async () => {
    const r = await pickSteer(dir, 'step-2', 'fake-s1');
    expect(r.board.track.steps[1]!.picked).toEqual({ id: 'fake-s1', by: 'human' });
    expect(r.stale.map((s) => s.id)).toEqual(['step-3', 'step-4']);
    expect(r.board.track.steps.map((s) => stepState(s, r.board.track.floor).state)).toEqual(['locked', 'locked', 'stale', 'waiting']);
    const again = await runSteerStep(dir, { adapter: 'fake', config: off, trials: 1 });
    expect(again.step.id).toBe('step-3');
    expect(again.trials.map((c) => c.id)).toEqual(['fake-s4']);
    expect(again.step.candidates.filter((c) => c.inputsHash === again.step.inputsHash).map((c) => c.id)).toEqual(['fake-s4']);
    await expect(pickSteer(dir, 'step-3', 'fake-s2')).rejects.toThrow(/fake-s2 was made on other inputs than step-3 has now: it is stale/);
    await expect(pickSteer(dir, 'step-4', 'fake-s9')).rejects.toThrow(/step-4 has no trial "fake-s9"/);
  });

  it('refuses to start a step on a locked frame that changed on disk', async () => {
    const board = await readSteer(dir);
    const s3 = board.track.steps[2]!;
    const c = s3.candidates.find((x) => x.id === s3.picked!.id)!;
    const last = (await pngFilesOf(join(dir, c.run))).at(-1)!;
    const bytes = await readFile(last);
    await writeFile(last, (await readFile((await pngFilesOf(join(dir, c.run)))[0]!)));
    await expect(runSteerStep(dir, { adapter: 'fake' })).rejects.toThrow(/step-3\/fake-s4: its last frame is not the frame step-4 starts on/);
    await writeFile(last, bytes);
  });

  it('with no floor and one trial a step, the first trial is locked whatever it reached: the steps without selection', async () => {
    const plain = join(root, 'steps');
    await planSteer(plain, { pack: packDir, step: 4, trials: 1, floor: null, prompt: 'discs' });
    for (let k = 0; k < 4; k += 1) expect((await runSteerStep(plain, { adapter: 'fake', config: off })).picked).toBe('fake-s1');
    const shapes = (await readSteer(plain)).track.steps.map((s) => s.candidates[0]!.gates.shape.medianCorrelation);
    const picked = (await readSteer(dir)).track.steps.slice(0, 2).map((s) => s.candidates.find((c) => c.id === s.picked!.id)!);
    expect(Math.max(...shapes)).toBeLessThan(picked[0]!.gates.shape.medianCorrelation);
  });

  it('reads a clip step by step the same way whatever made it, and keeps the record with no path of this machine', async () => {
    const one = await runPass({ pack: packDir, adapter: 'fake', out: join(root, 'one-shot'), seed: 1, video: false });
    const d = await driftOf(join(root, 'one-shot', 'frames'), packDir, 4, 16, join(root, 'work'));
    expect(d.steps.map((s) => [s.places, s.frames])).toEqual([[[0, 4], 5], [[4, 8], 4], [[8, 12], 4], [[12, 16], 4]]);
    expect(d.steps[0]!.seam).toBeNull();
    expect(d.clip.shape.frames).toBe(17);
    expect(d.steps.every((s) => s.shapeMedian > 0.65 && s.under === 0)).toBe(true);
    const rec = await steerRecordOf({ scene: 'discs', mode: 'one-shot', label: 'fake', adapter: 'fake', where: 'this machine', pack: packDir, stepFrames: 4, fps: 16, work: join(root, 'work'), oneShot: { frames: join(root, 'one-shot', 'frames'), cost: null, wallTimeS: one.wallTimeS.total, source: `a pass in ${join(root, 'one-shot')}` } });
    const git: GitRunner = async (args) => (args[0] === 'rev-parse' ? (args[1] === 'HEAD' ? 'abc123\n' : `${root}\n`) : `?? work/x.png\n?? steps/s1/f.png\n?? out/steer.json\n`);
    const steered = await steerRecordOf({ scene: 'discs', mode: 'steps', label: 'fake', adapter: 'fake', where: 'this machine', pack: packDir, stepFrames: 4, fps: 16, work: join(root, 'work'), board: join(root, 'steps'), outputDirs: [join(root, 'out')], git });
    expect(steered.provenance, 'the work, the board and the record\'s own folder are the run\'s: their untracked files leave the tree clean').toEqual({ commit: 'abc123', clean: true, thresholdsHash: thresholdsHash(), platform: platformOf() });
    expect(rec.provenance?.thresholdsHash).toBe(thresholdsHash());
    expect(rec.provenance?.commit === null ? rec.provenance.gitNote : rec.provenance?.commit).toMatch(/^([0-9a-f]{40}|git unavailable: .*)$/);
    for (const r of [rec, steered]) expect(steerRecordProblems(r)).toEqual([]);
    expect(steered.jobs).toBe(4);
    expect(steered.steps.map((s) => s.trial)).toEqual([1, 2, 3, 4].map(() => ({ id: 'fake-s1', by: 'gate', of: 1, start: expect.any(String) })));
    expect(steered.steps[1]!.trial!.start).toBe('given');
    expect(JSON.stringify([rec, steered])).not.toMatch(/[A-Za-z]:(\\\\|\/)|\/tmp\//);
    expect(d.thirds.map((t) => [t.places, t.frames])).toEqual([[[0, 5], 6], [[6, 10], 5], [[11, 16], 6]]);
    expect(steered.thirds).toHaveLength(3);
    const table = steerTable([steered, rec]).split('\n');
    expect(table[2]).toBe('**Clips of 17 frames.**');
    expect(table[4]).toBe('| scene | model | mode | step 1: shape · seam (motion) | step 2: shape · seam (motion) | step 3: shape · seam (motion) | step 4: shape · seam (motion) | thirds: shape (frames under the relative bar) | clip: frames under 0.65 · under the relative bar · median | flicker | jobs | price |');
    expect(table[6]).toMatch(/^\| discs \| fake \| one shot, with control \| /);
    expect(table[7]).toMatch(/^\| discs \| fake \| steps of 4, no selection \| .* \| this machine, \d+ min \|$/);
    // a longer clip, with more steps than fit as columns: one cell for the steps' shapes, one for the seams, under a table of its own
    const long = { ...steered, mode: 'picked' as const, trials: 3, pack: { ...steered.pack, frames: 41 }, steps: [...steered.steps, ...steered.steps] };
    const both = steerTable([long, steered]).split('\n');
    expect(both.filter((l) => l.startsWith('**Clips of '))).toEqual(['**Clips of 17 frames.**', '**Clips of 41 frames.**']);
    expect(both).toContain('| scene | model | mode | shape by step | seams: median · worst (motion) | thirds: shape (frames under the relative bar) | clip: frames under 0.65 · under the relative bar · median | flicker | jobs | price |');
    expect(both.at(-1)).toMatch(/^\| discs \| fake \| steps of 4, the gates pick \| (\d\.\d\d ){7}\d\.\d\d \((s1 ){7}s1 of 3\) \| \d+\.\d · \d+\.\d \(\d+\.\d\) \| /);
  });
});

describe('a steer record that is not what the table reads', () => {
  const published = join(import.meta.dirname, '..', 'steer');
  const good = async (): Promise<SteerRecord> => (await steerRecords(published))[0]!.record;
  const put = async (name: string, body: string): Promise<string> => {
    const dir = join(root, 'corrupt', name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'steer.json'), body);
    return dir;
  };

  it('is named by the table, whatever is wrong with it: no JSON, a file of another kind, a shape the table cannot read', async () => {
    const r = await good();
    const cases: Array<[string, string, RegExp]> = [
      ['truncated', '{"kind": "steer-drift", "ver', /steer\.json is not JSON/],
      ['empty', '', /steer\.json is not JSON/],
      ['other-kind', JSON.stringify({ ...r, kind: 'control-bench' }), /not a steer record: kind is not "steer-drift"/],
      ['array', '[]', /not a steer record: it is not an object/],
      ['no-thirds', JSON.stringify({ ...r, thirds: undefined }), /thirds is not three parts/],
      ['no-median', JSON.stringify({ ...r, steps: [{ ...r.steps[0]!, shapeMedian: null }, ...r.steps.slice(1)] }), /steps\[0\]\.shapeMedian is not a number/],
      ['no-mode', JSON.stringify({ ...r, mode: 'sideways' }), /mode is not one of one-shot, steps, picked/],
    ];
    for (const [name, body, message] of cases) {
      const dir = await put(name, body);
      await expect(steerRecords(dir), name).rejects.toThrow(message);
      await expect(steerRecords(dir), name).rejects.toThrow(join(dir, 'steer.json'));
    }
  });

  it('is named when one corrupt record sits among good ones, and when the same clip is recorded twice', async () => {
    const r = await good();
    const among = join(root, 'steer-among');
    await mkdir(join(among, 'a'), { recursive: true });
    await mkdir(join(among, 'b'), { recursive: true });
    await writeFile(join(among, 'a', 'steer.json'), JSON.stringify(r));
    await writeFile(join(among, 'b', 'steer.json'), '{nope');
    await expect(steerRecords(among)).rejects.toThrow(join(among, 'b', 'steer.json'));
    await writeFile(join(among, 'b', 'steer.json'), JSON.stringify(r));
    await expect(steerRecords(among)).rejects.toThrow(`${join(among, 'b', 'steer.json')} records the same clip as ${join(among, 'a', 'steer.json')}`);
    await writeFile(join(among, 'b', 'steer.json'), JSON.stringify({ ...r, stepFrames: r.stepFrames * 2 }));
    expect((await steerRecords(among)).map((f) => f.path)).toEqual(['a/steer.json', 'b/steer.json']);
  });

  it('is reported by the table command with the file in its message, and exit code 2', async () => {
    const dir = await put('cmd', '{nope');
    const errs: string[] = [];
    expect(await steerMain(['table', '--records', dir], () => undefined, (l) => void errs.push(l))).toBe(2);
    expect(errs.join('\n')).toContain(join(dir, 'steer.json'));
  });

  it('says what it finds wrong, and nothing of a published record', async () => {
    for (const f of await steerRecords(published)) expect(steerRecordProblems(f.record), f.path).toEqual([]);
    expect(steerRecordProblems({ ...(await good()), jobs: 'three', where: 'moon' })).toEqual(['where is neither "this machine" nor "provider"', 'jobs is not a number']);
    expect(steerRecordProblems({ ...(await good()), provenance: { commit: null, clean: null, thresholdsHash: '' } })).toEqual(['provenance.thresholdsHash is missing', 'provenance.platform is not an os, an arch and a Node version']);
  });
});

describe('the published steer table', () => {
  it('is the output of `steer table` over the published records: README.md holds nothing the records do not say', async () => {
    const neural = join(import.meta.dirname, '..');
    const text = await readFile(join(neural, 'README.md'), 'utf8');
    const a = text.indexOf(STEER_TABLE_START);
    const b = text.indexOf(STEER_TABLE_END);
    expect(a, `README.md has ${STEER_TABLE_START}`).toBeGreaterThanOrEqual(0);
    expect(b, `README.md has ${STEER_TABLE_END} after it`).toBeGreaterThan(a);
    const lines: string[] = [];
    expect(await steerMain(['table', '--records', join(neural, 'steer')], (l) => void lines.push(l), () => undefined)).toBe(0);
    const readme = text.slice(a + STEER_TABLE_START.length, b).trim();
    expect(readme.split('\n')).toEqual(lines.join('\n').trim().split('\n'));
    expect(readme).toBe(steerTable((await steerRecords(join(neural, 'steer'))).map((f) => f.record)));
  });
});

describe('the models that take steps', () => {
  it('comfy-wan starts on a frame with the 14B graph and the control; the 5B, or no control, does not', async () => {
    expect((await adapterOf('comfy-wan', { model: '14b' })).describe().steps).toEqual({ start: true, minNew: 4, multipleOf: 4 });
    expect((await adapterOf('comfy-wan', { model: '14b', control: 'off' })).describe().steps?.start).toBe(false);
    expect((await adapterOf('comfy-wan', { model: '5b' })).describe().steps?.start).toBe(false);
  });

  it('replicate takes steps only asked for the pack\'s length: 25 frames for 17 at 16 fps, 121 for 81', async () => {
    expect((await adapterOf('replicate')).describe().steps).toBeUndefined();
    expect((await adapterOf('replicate', { frames: 'pack' })).describe().steps).toEqual({ start: false, minNew: 6, multipleOf: 1 });
    expect(ltxFramesOf(17, 16)).toBe(25);
    expect(ltxFramesOf(81, 16)).toBe(LTX_FRAMES);
    expect(ltxFramesOf(2, 16)).toBe(9);
  });

  it('the 14B graph started on a frame: the frame goes in as the start image after the control, the samplers read the last conditioning', async () => {
    type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    const plain = await loadWorkflow('14b');
    const graph = withStartFrame(plain) as unknown as Graph;
    const p = plain as unknown as Graph;
    const fun = Object.keys(p).find((id) => p[id]!.class_type === 'Wan22FunControlToVideo')!;
    const ref = p[fun]!.inputs['ref_image'];
    const control = p[fun]!.inputs['control_video'];
    expect(graph['30']).toMatchObject({ class_type: 'WanImageToVideo', inputs: { positive: [fun, 0], negative: [fun, 1], start_image: ref } });
    expect(graph['31']).toMatchObject({ class_type: 'WanFunControlToVideo', inputs: { positive: ['30', 0], negative: ['30', 1], start_image: ref, control_video: control } });
    for (const id of ['11', '19']) expect(graph[id]!.inputs).toMatchObject({ positive: ['31', 0], negative: ['31', 1] });
    for (const k of ['width', 'height', 'length', 'batch_size', 'vae'] as const) expect(graph['31']!.inputs[k]).toEqual(p[fun]!.inputs[k]);
    expect(restyleGraph({ lightning: true, steps: 4, startFrame: true }, plain)).toMatchObject({ '31': { class_type: 'WanFunControlToVideo' } });
    expect(() => restyleGraph({ lightning: false, steps: 20, startFrame: true, noControl: true }, plain)).toThrow(/a start frame goes with the reference picture/);
    await expect(async () => withStartFrame(await loadWorkflow('5b'))).rejects.toThrow();
  });
});

describe('the steer command', () => {
  it('plans, steps, says where things stand, picks by hand and stitches; a refusal is exit 2, a step left open exit 1', async () => {
    const dir = join(root, 'cli');
    const lines: string[] = [];
    const errs: string[] = [];
    const run = (...args: string[]): Promise<number> => steerMain(['--', ...args, '--dir', dir], (l) => lines.push(l), (l) => errs.push(l));
    expect(await run('plan', packDir, '--step', '8', '--trials', '2', '--floor', '0.5,6')).toBe(0);
    expect(lines.join('\n')).toMatch(/\| step-1 \| 0-8 \| - \| 0 \| - \| ready \|/);
    expect(await run('step', '--adapter', 'fake', '--shift-px', '14', '--shift-seeds', '1')).toBe(0);
    expect(lines.at(-1)).toBe('step-1: the gates locked fake-s2');
    // a floor no trial reaches: the step stays open, with why
    expect(await run('plan', packDir, '--floor', '1,6')).toBe(0);
    lines.length = 0;
    expect(await run('step', '--adapter', 'fake')).toBe(1);
    expect(lines.at(-1)).toMatch(/^step-2 stays open: fake-s1: shape median [\d.]+ under 1; fake-s2: shape median [\d.]+ under 1$/);
    expect(await run('pick', 'step-2', 'fake-s2')).toBe(0);
    expect(lines.at(-1)).toBe('step-2: locked on fake-s2 by hand; nothing went stale');
    lines.length = 0;
    expect(await run('status')).toBe(0);
    expect(lines.join('\n')).toMatch(/\| step-2 \| 8-16 \| fake \| 2 \| fake-s2 by human: score/);
    lines.length = 0;
    expect(await run('stitch')).toBe(0);
    expect(lines[0]).toMatch(/^stitched 17 of 17 frames from step-1\/fake-s2 \(gate\) \+ step-2\/fake-s2 \(human\)$/);
    errs.length = 0;
    expect(await run('pick', 'step-2')).toBe(2);
    expect(errs.join('\n')).toMatch(/pick needs a trial id/);
    expect(await run('step', '--adapter', 'fake')).toBe(2);
    expect(errs.join('\n')).toMatch(/every step is locked/);
  });
});
