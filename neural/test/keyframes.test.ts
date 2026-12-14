/**
 * Keyframes first, video between them (KEYFRAMES.md), with no model and no GPU: the pure contract on a track built here (an approval is its
 * hash; approving another picture for keyframe k makes exactly the segments k-1 -> k and k -> k+1 stale and leaves every other hash; a
 * segment runs only between two approved ends), then a board on three drawn discs end to end (propose with the fake image model, approve,
 * run with `fake-ends`, stitch to the sum of the segments less the seams), the two gates (a candidate moved off its shapes, a segment whose
 * last frame is moved off the approved picture), the image models' registry, an image model plugged in as one file on recorded answers,
 * and the `keyframes` command.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pngFilesOf } from '@masia-media-lab/gates';
import { decodePng, encodePng, shiftRgba } from '@masia-media-lab/gen';
import { adapterOf } from '../src/adapter.ts';
import fakeImage from '../src/adapters/image/fake.ts';
import { imageAdapterIds, imageAdapterOf, loadImageAdapters, registerImageAdapter } from '../src/image-adapter.ts';
import { approve, planBoard, propose, readBoard, runSegment, sheet, statusOf, stitch } from '../src/keyframe-board.ts';
import { seamOf } from '../src/keyframe-gates.ts';
import { keyframesMain } from '../src/keyframes-cli.ts';
import { discsPack } from '../src/keyframes-demo.ts';
import {
  canRun, inputsHashOf, planSegments, runStale, segmentState, staleSegments, trackProblems, whyNotRun,
  type Candidate, type Keyframe, type KeyframeTrack, type Segment, type SegmentRun,
} from '../src/keyframes.ts';
import { framePath, readControlPack, writeControlPack } from '../src/pack.ts';
import { recorded } from './recorded.ts';

const H = (s: string | Uint8Array): string => createHash('sha256').update(s).digest('hex');

// -- the contract, on a track built here ---------------------------------------------------------------------------------------------

const PACK = H('a pack');
const candidate = (k: number, id: string): Candidate => ({
  id, image: `candidates/kf-${k}/${id}.png`, sha256: H(`${k} ${id}`), model: 'fake-image', seed: 1, prompt: '',
  gates: { shape: { status: 'PASS', correlation: 0.9, bar: 0.65, own: 0.95, reads: 'masks' } },
});
const keyframe = (k: number, approved?: 'a' | 'b'): Keyframe => ({
  id: `kf-${k}`, tMs: k * 1000, control: { pack: PACK, frame: k * 16, sha256: H(`frame ${k}`) }, candidates: [candidate(k, 'a'), candidate(k, 'b')],
  ...(approved ? { approved, approvedSha256: H(`${k} ${approved}`) } : {}),
});
const passing = (s: Segment, id = 'take-1'): SegmentRun => ({
  id, model: s.inputs.model, seed: 1, video: `segments/${s.id}/${id}/frames/`, frames: 17, inputs: s.inputs, inputsHash: s.inputsHash,
  gates: {
    shape: { status: 'PASS', frames: 17, bar: 0.65, ownMargin: 0.1, failedFrames: 0, failedFramesRelative: 0, worstCorrelation: 0.9, worstFrame: 0, medianCorrelation: 0.95, reads: 'masks' },
    seam: { first: { status: 'PASS', meanAbs: 1, bigShare: 0, maxAbs: 2 }, last: { status: 'PASS', meanAbs: 1, bigShare: 0, maxAbs: 2 } },
  },
});
const SETTINGS = { model: 'fake-ends', prompt: 'a street at dusk' };
/** Four keyframes, all approved with candidate a, three segments with a picked passing run each. */
function track(): KeyframeTrack {
  const keyframes = [0, 1, 2, 3].map((k) => keyframe(k, 'a'));
  const segments = planSegments(keyframes, SETTINGS).map((s) => ({ ...s, runs: [passing(s)], pick: 'take-1' }));
  return { controlPack: 'control-pack', ...SETTINGS, keyframes, segments };
}
const reapprove = (t: KeyframeTrack, k: number, with_: 'a' | 'b'): Segment[] =>
  planSegments(t.keyframes.map((x, i) => (i === k ? keyframe(k, with_) : x)), t, t.segments);

describe('the keyframes contract', () => {
  it('locks an approval to its picture: a segment is made from the approved hashes, the pack stretch, the model and the prompt', () => {
    const t = track();
    expect(trackProblems(t)).toEqual([]);
    const s = t.segments[1]!;
    expect(s).toMatchObject({ id: 'kf-1_kf-2', from: 'kf-1', to: 'kf-2' });
    expect(s.inputs).toEqual({ from: H('1 a'), to: H('2 a'), pack: PACK, frames: [16, 32], model: 'fake-ends', prompt: 'a street at dusk' });
    expect(s.inputsHash).toBe(H(JSON.stringify([H('1 a'), H('2 a'), PACK, 16, 32, 'fake-ends', 'a street at dusk'])));
    expect(s.inputsHash).toBe(inputsHashOf(s.inputs));
    // the lock: an approval whose hash is not the candidate's is a broken track
    const forged = { ...t, keyframes: t.keyframes.map((k, i) => (i === 1 ? { ...k, approvedSha256: H('another picture') } : k)) };
    expect(trackProblems(forged).join('\n')).toMatch(/keyframe kf-1: approvedSha256 is not the sha256 of the approved candidate/);
    // planned again on the same keyframes: the same hashes, the runs and the picks kept
    expect(planSegments(t.keyframes, t, t.segments)).toEqual(t.segments);
  });

  it('approving another picture for keyframe k makes exactly k-1 -> k and k -> k+1 stale, and keeps every other hash', () => {
    const t = track();
    const after = reapprove(t, 1, 'b');
    const stale = staleSegments(t.segments, after);
    expect(stale.map((s) => s.id)).toEqual(['kf-0_kf-1', 'kf-1_kf-2']);
    expect(stale.every((s) => s.reasons.length === 1 && /^kf-1: the approved image changed \(/.test(s.reasons[0]!))).toBe(true);
    expect(after[2]!.inputsHash).toBe(t.segments[2]!.inputsHash);
    expect(after.map((s) => segmentState(s).state)).toEqual(['stale', 'stale', 'current']);
    expect(runStale(after[0]!, after[0]!.runs[0]!)).toEqual([`kf-1: the approved image changed (${H('1 a').slice(0, 8)} -> ${H('1 b').slice(0, 8)})`]);
    // the first and the last keyframe have one neighbour each
    expect(staleSegments(t.segments, reapprove(t, 0, 'b')).map((s) => s.id)).toEqual(['kf-0_kf-1']);
    expect(staleSegments(t.segments, reapprove(t, 3, 'b')).map((s) => s.id)).toEqual(['kf-2_kf-3']);
    // approving the same picture again changes nothing
    expect(staleSegments(t.segments, reapprove(t, 2, 'a'))).toEqual([]);
  });

  it('runs a segment only between two approved ends, and a change of model or prompt makes its runs stale', () => {
    const t = track();
    const open = planSegments(t.keyframes.map((x, i) => (i === 2 ? keyframe(2) : x)), t, t.segments);
    expect(open.map(canRun)).toEqual([true, false, false]);
    expect(whyNotRun(open[1]!)).toEqual(['kf-2 is not approved']);
    expect(whyNotRun(open[2]!)).toEqual(['kf-2 is not approved']);
    expect(segmentState(open[1]!)).toEqual({ state: 'waiting', reasons: ['kf-2 is not approved'] });
    const otherModel = { ...t.segments[0]!, inputs: { ...t.segments[0]!.inputs, model: 'another-model' } };
    const moved = planSegments(t.keyframes, t, [otherModel, ...t.segments.slice(1)]);
    expect(staleSegments(t.segments, moved)).toEqual([{ id: 'kf-0_kf-1', reasons: ['the model changed (fake-ends -> another-model)'] }]);
    const otherPrompt = { ...t.segments[2]!, inputs: { ...t.segments[2]!.inputs, prompt: 'at noon' } };
    expect(staleSegments(t.segments, planSegments(t.keyframes, t, [...t.segments.slice(0, 2), otherPrompt]))).toEqual([{ id: 'kf-2_kf-3', reasons: ['the prompt changed'] }]);
  });
});

// -- the seam gate ----------------------------------------------------------------------------------------------------------------------

describe('the seam gate', () => {
  it('holds on the same picture and fails on one moved two pixels', () => {
    const pack = discsPack(3, 160, 88);
    const a = pack.frames[1]!;
    expect(seamOf(a, a, 'same').numbers).toEqual({ status: 'PASS', meanAbs: 0, bigShare: 0, maxAbs: 0 });
    const moved = seamOf(a, encodePng(shiftRgba(decodePng(a), 2)), 'moved 2 px');
    expect(moved.numbers.status).toBe('FAIL');
    expect(moved.numbers.bigShare).toBeGreaterThan(0.01);
    expect(moved.gate.status).toBe('FAIL');
    expect(seamOf(a, encodePng({ width: 80, height: 44, data: new Uint8Array(80 * 44 * 4) }), 'smaller').numbers.status).toBe('FAIL');
  });
});

// -- the image models -------------------------------------------------------------------------------------------------------------------

describe('the image models', () => {
  it('are a file each in adapters/image, picked by id, and an id is registered once', async () => {
    expect(await imageAdapterIds()).toEqual(['fake']);
    await expect(imageAdapterOf('nope')).rejects.toThrow(/no image adapter "nope": the image adapters are fake/);
    expect(() => registerImageAdapter(fakeImage)).toThrow(/the image adapter "fake" is registered already/);
    expect((await imageAdapterOf('fake')).describe()).toMatchObject({ id: 'fake', needs: 'nothing', deterministic: true });
    expect((await adapterOf('fake-ends')).describe()).toMatchObject({ id: 'fake-ends', ends: true });
    expect((await adapterOf('fake')).describe().ends).toBeUndefined();
  });
});

// -- a board, end to end ----------------------------------------------------------------------------------------------------------------

let root: string;
let packDir: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mml-keyframes-'));
  packDir = join(root, 'pack');
  await writeControlPack(packDir, discsPack(17, 160, 88));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('a board on three discs', () => {
  // 16 fps: 0, 250, 500, 1000 ms are pack frames 0, 4, 8, 16; the segments are 5, 5 and 9 frames long
  const AT = [0, 250, 500, 1000];
  let dir: string;
  beforeAll(() => {
    dir = join(root, 'board');
  });

  it('plans a keyframe a time, on the pack frame at it, and a segment a pair', async () => {
    const r = await planBoard(dir, { pack: packDir, at: AT });
    expect(r.added).toEqual(['kf-0', 'kf-250', 'kf-500', 'kf-1000']);
    expect(r.board.track.keyframes.map((k) => k.control.frame)).toEqual([0, 4, 8, 16]);
    expect(r.board.track.segments.map((s) => s.id)).toEqual(['kf-0_kf-250', 'kf-250_kf-500', 'kf-500_kf-1000']);
    expect(r.board.track.segments.every((s) => segmentState(s).state === 'waiting')).toBe(true);
    const pack = await readControlPack(packDir);
    expect(r.board.track.keyframes[1]!.control).toEqual({ pack: pack.contentHash, frame: 4, sha256: H(await readFile(framePath(pack, 'frames', 4))) });
    await expect(planBoard(join(root, 'off'), { pack: packDir, at: [0, 2000] })).rejects.toThrow(/the pack has no frame at 2000 ms \(frame 32 at 16 fps\); the nearest it holds are 16/);
  });

  it('proposes candidates read by the shape gate, and refuses to approve one moved off its shapes', async () => {
    for (const k of ['kf-0', 'kf-250', 'kf-500', 'kf-1000']) {
      const { candidates } = await propose(dir, k, { adapter: 'fake', count: 2, seed: 1 });
      expect(candidates.map((c) => c.id)).toEqual(['fake-s1', 'fake-s2']);
      expect(candidates.every((c) => c.gates.shape.status === 'PASS' && c.model === 'fake-image')).toBe(true);
      expect(candidates[0]!.sha256).toBe(H(await readFile(join(dir, candidates[0]!.image))));
    }
    const off = await propose(dir, 'kf-500', { adapter: 'fake', seed: 7, config: { shiftPx: 30 } });
    const moved = off.candidates[0]!;
    expect(moved.gates.shape.status).toBe('FAIL');
    expect(moved.gates.shape.correlation).toBeLessThan(moved.gates.shape.bar);
    await expect(approve(dir, 'kf-500', moved.id)).rejects.toThrow(/failed the shape gate .* approve it only with --accept-failed/);
  });

  it('will not run a segment until both its ends are approved, nor with a model that takes no ends', async () => {
    await approve(dir, 'kf-0', 'fake-s1');
    await expect(runSegment(dir, 'kf-0_kf-250', { adapter: 'fake-ends' })).rejects.toThrow(/kf-0_kf-250 cannot run: kf-250 is not approved/);
    for (const k of ['kf-250', 'kf-500', 'kf-1000']) await approve(dir, k, 'fake-s1');
    await expect(runSegment(dir, 'kf-0_kf-250', { adapter: 'fake' })).rejects.toThrow(/fake does not take a first and a last frame/);
    await expect(propose(dir, 'kf-250', { adapter: 'fake' })).rejects.toThrow(/kf-250 is approved \(fake-s1, sha256 [0-9a-f]{12}\): an approved picture is not made again/);
  });

  it('locks an approval to the bytes: a picture changed on disk is refused', async () => {
    const board = await readBoard(dir);
    const kf = board.track.keyframes[1]!;
    const file = join(dir, kf.candidates.find((c) => c.id === kf.approved)!.image);
    expect(kf.approvedSha256).toBe(H(await readFile(file)));
    const bytes = await readFile(file);
    await writeFile(file, encodePng(shiftRgba(decodePng(new Uint8Array(bytes)), 1)));
    await expect(runSegment(dir, 'kf-0_kf-250', { adapter: 'fake-ends' })).rejects.toThrow(/kf-250: candidates\/kf-250\/fake-s1\.png is not the picture that was approved/);
    await writeFile(file, bytes);
  });

  it('runs every segment on its approved ends and stitches them to the sum of their frames less one a seam', async () => {
    for (const s of ['kf-0_kf-250', 'kf-250_kf-500', 'kf-500_kf-1000']) {
      const r = await runSegment(dir, s, { adapter: 'fake-ends', seed: 1 });
      expect(r.passed).toBe(true);
      expect(r.picked).toBe(true);
      expect(r.run.gates.seam.first.status).toBe('PASS');
      expect(r.run.gates.seam.last.status).toBe('PASS');
      expect(r.run.gates.seam.last.meanAbs).toBeLessThan(1.5);
    }
    const board = await readBoard(dir);
    expect(board.track.model).toBe('fake-ends');
    expect(board.track.segments.map((s) => s.runs[0]!.frames)).toEqual([5, 5, 9]);
    expect(board.track.segments.every((s) => segmentState(s).state === 'current')).toBe(true);
    const st = await stitch(dir);
    expect(st.frames).toBe(5 + 5 + 9 - 2);
    expect(st.seams.map((s) => s.at)).toEqual(['kf-250', 'kf-500']);
    expect(st.seams.every((s) => s.numbers.status === 'PASS')).toBe(true);
    expect((await pngFilesOf(join(dir, 'stitched', 'frames'))).length).toBe(17);
    // the frame on kf-250 is there once: the last of the first segment, not again as the first of the second
    const first = await pngFilesOf(join(dir, 'segments', 'kf-0_kf-250', 'fake-ends-s1', 'frames'));
    expect(await readFile(join(dir, 'stitched', 'frames', 'f0004.png'))).toEqual(await readFile(first[4]!));
  });

  it('fails the seam gate on a run whose last frame is moved off the approved picture, and does not pick it', async () => {
    const r = await runSegment(dir, 'kf-500_kf-1000', { adapter: 'fake-ends', seed: 9, config: { shiftPx: 2, shiftFrames: '8' } });
    expect(r.run.gates.seam.first.status).toBe('PASS');
    expect(r.run.gates.seam.last.status).toBe('FAIL');
    expect(r.run.gates.seam.last.meanAbs).toBeGreaterThan(3);
    expect(r.run.gates.shape.status).toBe('PASS');
    expect(r.passed).toBe(false);
    expect(r.picked).toBe(false);
    const s = (await readBoard(dir)).track.segments[2]!;
    expect(s.pick).toBe('fake-ends-s1');
    expect(segmentState(s).state).toBe('current');
  });

  it('approving another picture for keyframe 2 makes exactly its two segments stale; they run again and stitch again', async () => {
    const before = await readBoard(dir);
    const { stale, board } = await approve(dir, 'kf-250', 'fake-s2');
    expect(stale.map((s) => s.id)).toEqual(['kf-0_kf-250', 'kf-250_kf-500']);
    expect(board.track.segments[2]!.inputsHash).toBe(before.track.segments[2]!.inputsHash);
    expect(board.track.segments.map((s) => segmentState(s).state)).toEqual(['stale', 'stale', 'current']);
    expect(statusOf(board)).toMatch(/\| kf-0_kf-250 \| 0-4 \(5\) \| fake-ends \| 1 \(1 stale\) \|.*\| stale: kf-250: the approved image changed/);
    await expect(stitch(dir)).rejects.toThrow(/not every segment has a current pick: kf-0_kf-250 is stale .*; kf-250_kf-500 is stale/);
    for (const s of stale) expect((await runSegment(dir, s.id, { adapter: 'fake-ends', seed: 2 })).passed).toBe(true);
    expect((await stitch(dir)).frames).toBe(17);
  });

  it('a new prompt makes the segment\'s earlier runs stale', async () => {
    const r = await runSegment(dir, 'kf-500_kf-1000', { adapter: 'fake-ends', seed: 3, prompt: 'the discs at dusk' });
    expect(r.settings).toEqual(['the prompt changed']);
    const s = (await readBoard(dir)).track.segments[2]!;
    expect(s.runs.map((x) => runStale(s, x).length > 0)).toEqual([true, true, false]);
    expect(s.pick).toBe(r.run.id);
  });

  it('draws the board as one sheet', async () => {
    const file = await sheet(dir, join(root, 'sheet.png'), 120);
    const img = decodePng(new Uint8Array(await readFile(file)));
    expect(img.width).toBeGreaterThan(5 * 120);
  });

  it('planned again on other times: the keyframes kept keep their approval, a segment between kept ends keeps its hash', async () => {
    const before = await readBoard(dir);
    const r = await planBoard(dir, { pack: packDir, at: [0, 250, 750, 1000] });
    expect(r.added).toEqual(['kf-750']);
    expect(r.removed).toEqual(['kf-500']);
    expect(r.board.track.keyframes.find((k) => k.id === 'kf-250')!.approved).toBe('fake-s2');
    expect(r.board.track.segments.map((s) => s.id)).toEqual(['kf-0_kf-250', 'kf-250_kf-750', 'kf-750_kf-1000']);
    expect(r.board.track.segments[0]!.inputsHash).toBe(before.track.segments[0]!.inputsHash);
    expect(r.stale.map((s) => s.id)).toEqual(['kf-250_kf-750', 'kf-750_kf-1000']);
  });
});

// -- an image model plugged in as one file ----------------------------------------------------------------------------------------------

describe('an image model plugged in as one file', () => {
  const KEY = 'EXAMPLE_IMAGE_KEY';
  const secret = 'recorded-test-key-0002';
  afterAll(() => {
    delete process.env[KEY];
  });

  it('is refused without its key, proposes on recorded answers with it, and keeps the key off the board', async () => {
    expect(await loadImageAdapters(fileURLToPath(new URL('./fixtures/adapters/image/', import.meta.url)))).toEqual(['example-image']);
    expect(await imageAdapterIds()).toEqual(['example-image', 'fake']);
    const dir = join(root, 'board-cloud');
    await planBoard(dir, { pack: packDir, at: [0, 1000] });
    const pack = await readControlPack(packDir);
    const service = await recorded({
      'POST /v1/images': [{ status: 201, json: { id: 'img-3' } }],
      'GET /v1/images/img-3': [{ status: 200, json: { status: 'running' } }, { status: 200, json: { status: 'done', image: '/v1/files/img-3.png' } }],
      'GET /v1/files/img-3.png': [{ status: 200, body: new Uint8Array(await readFile(framePath(pack, 'frames', 16))), type: 'image/png' }],
    });
    try {
      delete process.env[KEY];
      await expect(propose(dir, 'kf-1000', { adapter: 'example-image', config: { url: service.url, pollMs: 5 }, seed: 5 })).rejects.toThrow(/example-image: no key: set EXAMPLE_IMAGE_KEY in the environment/);
      expect(service.asked).toEqual([]);

      process.env[KEY] = secret;
      const { candidates } = await propose(dir, 'kf-1000', { adapter: 'example-image', config: { url: service.url, pollMs: 5 }, seed: 5 });
      expect(service.asked.map((a) => a.what)).toEqual(['POST /v1/images', 'GET /v1/images/img-3', 'GET /v1/images/img-3', 'GET /v1/files/img-3.png']);
      expect(service.asked.every((a) => a.auth === `Bearer ${secret}`)).toBe(true);
      expect(candidates[0]).toMatchObject({ id: 'example-image-s5', model: 'example-image-1', seed: 5, gates: { shape: { status: 'PASS' } } });
      const written = (await readdir(dir, { recursive: true })).filter((f) => f.endsWith('.json'));
      expect(written).toContain(join('candidates', 'kf-1000', 'example-image-s5.job', 'job.json'));
      for (const f of written) expect(await readFile(join(dir, f), 'utf8')).not.toContain(secret);
    } finally {
      await service.close();
    }
  });
});

// -- the command ------------------------------------------------------------------------------------------------------------------------

describe('the keyframes command', () => {
  it('plans, proposes, approves, runs, says where things stand and stitches; a refusal is exit 2, a failed check exit 1', async () => {
    const dir = join(root, 'board-cli');
    const lines: string[] = [];
    const errs: string[] = [];
    const run = (...argv: string[]): Promise<number> => keyframesMain(['--', ...argv, '--dir', dir], (l) => void lines.push(l), (l) => void errs.push(l));
    expect(await run('plan', packDir, '--at', '0,500,1000')).toBe(0);
    expect(lines.join('\n')).toMatch(/added kf-0, kf-500, kf-1000/);
    for (const k of ['kf-0', 'kf-500', 'kf-1000']) expect(await run('propose', k, '--adapter', 'fake', '--count', '2')).toBe(0);
    expect(await run('approve', 'kf-0', 'fake-s1')).toBe(0);
    errs.length = 0;
    expect(await run('run', 'kf-0_kf-500', '--adapter', 'fake-ends')).toBe(2);
    expect(errs.join('\n')).toMatch(/kf-0_kf-500 cannot run: kf-500 is not approved/);
    expect(await run('approve', 'kf-500', 'fake-s1')).toBe(0);
    expect(await run('approve', 'kf-1000', 'fake-s2')).toBe(0);
    lines.length = 0;
    expect(await run('run', 'kf-0_kf-500', '--adapter', 'fake-ends')).toBe(0);
    expect(lines.at(-1)).toBe('PASS: fake-ends-s1, 9 frames, picked');
    expect(await run('run', 'kf-500_kf-1000', '--adapter', 'fake-ends', '--seed', '4', '--shift-px', '3', '--shift-frames', '0')).toBe(1);
    expect(await run('run', 'kf-500_kf-1000', '--adapter', 'fake-ends', '--seed', '5')).toBe(0);
    lines.length = 0;
    expect(await run('status')).toBe(0);
    expect(lines.join('\n')).toMatch(/\| kf-500_kf-1000 \| 8-16 \(9\) \| fake-ends \| 2 \| fake-ends-s5: shape PASS.* \| current \|/);
    lines.length = 0;
    expect(await run('stitch')).toBe(0);
    expect(lines[0]).toBe('stitched 17 frames from kf-0_kf-500/fake-ends-s1 (9) + kf-500_kf-1000/fake-ends-s5 (9): 18 less 1 seam frame');
    lines.length = 0;
    expect(await run('adapters')).toBe(0);
    expect(lines).toEqual(['image: example-image, fake', 'video: comfy-wan, fake, fake-ends, replicate, runway, topaz']);
    errs.length = 0;
    expect(await run('approve', 'kf-0')).toBe(2);
    expect(errs.join('\n')).toMatch(/approve needs a candidate id/);
    expect(await run('nope')).toBe(2);
  });
});
