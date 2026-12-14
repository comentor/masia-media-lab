/**
 * The neural pass over any engine's pack, with no model and no GPU: packs drawn here (three discs that move, in 2D with masks alone and
 * with depth and a camera), the `fake` adapter end to end (pack, run, checks, record, iteration table), a picture moved off its shapes
 * that the shape gate must catch, the pack contract's checks, the adapter registry, `comfy-wan` against a fake ComfyUI in this process
 * (gen's), which must be asked to free the card after the run, and a model plugged in as one file (test/fixtures/adapters/) on recorded
 * answers: refused without its key, run with it, the key kept off the record. The comfy-wan test needs ffmpeg for the control video: it
 * skips without it unless MML_REQUIRE_RENDER is set.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodePng } from '@masia-media-lab/gates';
import { encodePng, packFakeClip, startFakeComfy } from '@masia-media-lab/gen';
import { adapterIds, adapterOf, loadAdapters, registerAdapter } from '../src/adapter.ts';
import { controlFramesOfPack } from '../src/adapters/comfy-wan.ts';
import fakeModel, { rgbaOf } from '../src/adapters/fake.ts';
import { iterationTable, neuralProblems, runProblems, type SceneWithNeural } from '../src/contract.ts';
import { FFMPEG } from '../src/control.ts';
import { gateView, grey8Png, maskIds, PackError, readControlPack, writeControlPack, type PackInput } from '../src/pack.ts';
import { passMain } from '../src/pass-cli.ts';
import { neuralPassOf, runPass, shapeNumbersOf, type PassJournal } from '../src/pass.ts';
import { PROFILES } from '../src/workflow.ts';
import { REQUIRE_RENDER } from './env.ts';
import { recorded } from './recorded.ts';

const W = 192;
const H = 112;
const N = 9;

interface Disc { readonly cx: number; readonly cy: number; readonly r: number; readonly rgb: readonly [number, number, number]; readonly id: number; readonly code: number }
const discsAt = (place: number): Disc[] => [
  { cx: 40 + 3 * place, cy: 40, r: 18, rgb: [230, 80, 60], id: 1, code: 20000 },
  { cx: 104 + 2 * place, cy: 72, r: 22, rgb: [60, 160, 230], id: 2, code: 32000 },
  { cx: 160 - 2 * place, cy: 34, r: 14, rgb: [240, 220, 90], id: 3, code: 26000 },
];
const bodyAt = (discs: Disc[], x: number, y: number): Disc | undefined => discs.find((d) => (x - d.cx) ** 2 + (y - d.cy) ** 2 <= d.r * d.r);

/** A 16-bit grey PNG, the depth codes of a pack. */
function grey16Png(width: number, height: number, codes: Uint16Array): Uint8Array {
  const raw = Buffer.alloc((width * 2 + 1) * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) raw.writeUInt16BE(codes[y * width + x]!, y * (width * 2 + 1) + 1 + x * 2);
  const chunk = (type: string, body: Uint8Array): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'latin1');
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 16;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

/** The layers of one frame: the picture, a colour mask (one colour a body, black nothing), the ids as 8-bit grey, the depth codes. */
function drawn(place: number): { frame: Uint8Array; colourMask: Uint8Array; greyMask: Uint8Array; depth: Uint8Array } {
  const discs = discsAt(place);
  const rgba = new Uint8Array(W * H * 4);
  const ids = new Uint8Array(W * H);
  const codes = new Uint16Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const p = y * W + x;
      const d = bodyAt(discs, x, y);
      rgba.set(d ? [...d.rgb, 255] : [0, 0, 0, 255], p * 4);
      ids[p] = d?.id ?? 0;
      codes[p] = d?.code ?? 0;
    }
  }
  return { frame: encodePng({ width: W, height: H, data: rgba }), colourMask: encodePng({ width: W, height: H, data: rgba }), greyMask: grey8Png(W, H, ids), depth: grey16Png(W, H, codes) };
}

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false);

function pack2d(frames = N): PackInput {
  const d = Array.from({ length: frames }, (_, i) => drawn(i));
  return { engine: 'discs-2d', fps: 16, width: W, height: H, written: d.map((_, i) => i), frames: d.map((x) => x.frame), masks: d.map((x) => x.colourMask) };
}
function packDepth(): PackInput {
  const d = Array.from({ length: N }, (_, i) => drawn(i));
  const written = d.map((_, i) => 100 + i);
  return {
    engine: 'discs-3d', width: W, height: H, written, frames: d.map((x) => x.frame), masks: d.map((x) => x.greyMask), depth: d.map((x) => x.depth),
    camera: { frames: written.map((frame) => ({ frame, near: 1, far: 100 })) }, legend: [{ id: 0, name: 'sky' }, { id: 1, name: 'red' }, { id: 2, name: 'blue' }, { id: 3, name: 'yellow' }],
  };
}

let root: string;
let flat: string;
let deep: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mml-neural-pass-'));
  flat = join(root, 'pack-2d');
  deep = join(root, 'pack-3d');
  await writeControlPack(flat, pack2d());
  await writeControlPack(deep, packDepth());
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('the control pack', () => {
  it('is read back with what it holds and what the shape gate can read of it', async () => {
    const p = await readControlPack(flat);
    expect(p).toMatchObject({ engine: 'discs-2d', fps: 16, width: W, height: H, written: [0, 1, 2, 3, 4, 5, 6, 7, 8], layers: { frames: 'frames', masks: 'masks', depth: null, normals: null }, camera: false, skyId: 0, reads: 'masks' });
    const manifest = JSON.parse(await readFile(join(flat, 'manifest.json'), 'utf8')) as { contentHash: string; files: unknown[] };
    expect(p.contentHash).toBe(manifest.contentHash);
    expect(manifest.files).toHaveLength(2 * N);
    expect(await readControlPack(deep)).toMatchObject({ engine: 'discs-3d', fps: null, written: [100, 101, 102, 103, 104, 105, 106, 107, 108], camera: true, reads: 'depth+masks' });
  });

  it('is refused with a file that is not the one listed, a frame not listed, or depth with no camera', async () => {
    const bad = join(root, 'pack-bad');
    await writeControlPack(bad, pack2d());
    const file = join(bad, 'masks', 'f0003.png');
    const was = await readFile(file);
    await writeFile(file, drawn(5).colourMask);
    await expect(readControlPack(bad)).rejects.toThrow(/masks\/f0003\.png (is \d+ bytes|does not match its sha256)/);
    await writeFile(file, was);
    const manifest = JSON.parse(await readFile(join(bad, 'manifest.json'), 'utf8')) as { files: { path: string }[] };
    manifest.files = manifest.files.filter((f) => f.path !== 'frames/f0002.png');
    await writeFile(join(bad, 'manifest.json'), JSON.stringify(manifest));
    await expect(readControlPack(bad)).rejects.toThrow(/does not list frames\/f0002\.png/);
    const { camera: _c, ...noCamera } = packDepth();
    await expect(writeControlPack(join(root, 'pack-nocam'), noCamera)).rejects.toThrow(PackError);
  });

  it('numbers a colour mask: black is the sky, every other colour a body of its own', () => {
    const ids = maskIds(decodePng(drawn(0).colourMask), 0);
    const at = (x: number, y: number): number => ids[y * W + x]!;
    expect(at(0, 0)).toBe(0);
    expect(new Set([at(40, 40), at(104, 72), at(160, 34)]).size).toBe(3);
    expect([at(40, 40), at(104, 72), at(160, 34)]).not.toContain(0);
    expect(maskIds(decodePng(drawn(0).greyMask), 0)[40 * W + 40]).toBe(1);
  });

  it('is laid out for the shape gate: ids recoded, a depth of nothing, made once per content hash', async () => {
    const p = await readControlPack(flat);
    const view = await gateView(p, join(root, 'view-2d'));
    expect((await readdir(join(view, 'ids'))).length).toBe(N);
    const depth = decodePng(await readFile(join(view, 'depth', 'f0004.png')));
    expect(depth.samples.every((v) => v === 0)).toBe(true);
    const ids = decodePng(await readFile(join(view, 'ids', 'f0004.png')));
    expect(ids).toMatchObject({ channels: 1, depth: 8 });
    const made = (await stat(join(view, 'manifest.json'))).mtimeMs;
    expect(await gateView(p, join(root, 'view-2d'))).toBe(view);
    expect((await stat(join(view, 'manifest.json'))).mtimeMs).toBe(made);
  });

  it('gives a model without depth the outlines of its masks', async () => {
    const controls = await controlFramesOfPack(await readControlPack(flat));
    expect(controls).toHaveLength(N);
    const lit = controls[0]!.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
    expect(lit).toBeGreaterThan(100);
    expect(lit).toBeLessThan(W * H * 0.1);
  });
});

describe('the adapters', () => {
  it('are a file each, picked by id, and an id is registered once', async () => {
    expect(await adapterIds()).toEqual(['comfy-wan', 'fake', 'fake-ends', 'replicate', 'runway', 'topaz']);
    await expect(adapterOf('nope')).rejects.toThrow(/no adapter "nope": the adapters are comfy-wan, fake, fake-ends, replicate, runway, topaz/);
    expect(() => registerAdapter(fakeModel)).toThrow(/the adapter "fake" is registered already/);
    expect(() => registerAdapter({ ...fakeModel, id: 'Fake' })).toThrow(/short and lower-case/);
    expect(() => registerAdapter({ ...fakeModel, id: 'fake-2', needsEnv: ['a key'] })).toThrow(/needsEnv/);
    expect((await adapterOf('fake')).describe()).toMatchObject({ id: 'fake', needs: 'nothing', deterministic: true, needsEnv: [] });
    expect((await adapterOf('comfy-wan')).describe()).toMatchObject({ id: 'comfy-wan', needs: 'gpu-worker', model: PROFILES['5b'].id, needsEnv: [] });
    await expect(adapterOf('comfy-wan', { model: '7b' })).rejects.toThrow(/5b or 14b/);
    await expect(adapterOf('fake', { shiftFrames: 'a' })).rejects.toThrow(/shiftFrames/);
    await expect(adapterOf('fake', { pollMs: 0 })).rejects.toThrow(/pollMs/);
  });
});

describe('a pass with the fake adapter', () => {
  let kept: PassJournal;
  let moved: PassJournal;
  beforeAll(async () => {
    kept = await runPass({ pack: flat, adapter: 'fake', out: join(root, 'run-kept'), seed: 3, video: false });
    moved = await runPass({ pack: flat, adapter: 'fake', adapterConfig: { shiftPx: 24, shiftFrames: '4' }, out: join(root, 'run-moved'), seed: 3, runId: 'moved', video: false });
  });

  it('keeps the shapes, reads the masks alone of a pack without depth, and writes its journal', async () => {
    expect(kept.pass).toBe(true);
    expect(kept.record).toMatchObject({ id: 'fake-s3', model: 'fake', seed: 3, video: 'frames/' });
    expect(kept.record.gates.shape).toMatchObject({ status: 'PASS', frames: N, bar: 0.65, ownMargin: 0.1, failedFrames: 0, failedFramesRelative: 0, reads: 'masks' });
    expect(kept.record.gates.shape.medianCorrelation).toBeGreaterThan(0.8);
    expect(kept.record.gates.flicker).toMatchObject({ status: 'SKIP' });
    expect(kept.record.gates.sky).toMatchObject({ framesRead: N, framesOver: 0 });
    expect(runProblems(kept.record)).toEqual([]);
    expect(await neuralPassOf(join(root, 'run-kept'))).toEqual(kept.record);
    expect((await readdir(join(root, 'run-kept', 'frames'))).length).toBe(N);
  });

  it('gives the same bytes for the same pack and seed', async () => {
    const again = await runPass({ pack: flat, adapter: 'fake', out: join(root, 'run-again'), seed: 3, video: false });
    const a = await readFile(join(root, 'run-kept', 'frames', 'f0005.png'));
    const b = await readFile(join(root, 'run-again', 'frames', 'f0005.png'));
    expect(sha(a)).toBe(sha(b));
    expect(again.record.gates).toEqual(kept.record.gates);
  });

  it('fails the shape gate on the frame whose picture was moved off its shapes, and on that frame alone', () => {
    expect(moved.pass).toBe(false);
    expect(moved.record.gates.shape).toMatchObject({ status: 'FAIL', failedFrames: 1, failedFramesRelative: 1, worstFrame: 4 });
    expect(moved.record.gates.shape.worstCorrelation).toBeLessThan(0.65);
    expect(runProblems(moved.record)).toEqual([]);
  });

  it('becomes a scene\'s record and its iteration table', async () => {
    const p = await readControlPack(flat);
    const scene: SceneWithNeural = {
      id: 's01',
      artifacts: [{ id: 'discs', kind: 'data', title: 'Three discs', src: 'packs/discs', sha256: p.contentHash }],
      neural: [{ id: 'p1', adapter: 'fake', controlPack: 'discs', runs: [await neuralPassOf(join(root, 'run-kept')), await neuralPassOf(join(root, 'run-moved'), { video: 'runs/moved.mp4' })], pick: 'fake-s3' }],
    };
    expect(neuralProblems(scene)).toEqual([]);
    const table = iterationTable(scene);
    expect(table.rows.map((r) => [r.run, r.shape, r.failedFramesRelative, r.picked])).toEqual([['fake-s3', 'PASS', 0, true], ['moved', 'FAIL', 1, false]]);
    const lines = table.markdown.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[2]).toMatch(/^\| p1 \| fake-s3 \| fake \| 3 \| PASS \| masks \| 0 of 9 \| 0 \| .* \| SKIP \| yes \|$/);
    expect(lines[3]).toMatch(/^\| p1 \| moved \| fake \| 3 \| FAIL \| masks \| 1 of 9 \| 1 \| /);
    expect(neuralProblems({ ...scene, neural: [{ ...scene.neural![0]!, controlPack: 'nope', pick: 'zz' }] })).toEqual([
      'scene s01, pass p1: the control pack "nope" is not an artifact of the scene',
      'scene s01, pass p1: the pick "zz" is not one of its runs',
    ]);
  });

  it('reads a pack with depth through its depth and masks', async () => {
    const j = await runPass({ pack: deep, adapter: 'fake', out: join(root, 'run-deep'), seed: 1, video: false });
    expect(j.pass).toBe(true);
    expect(j.record.gates.shape).toMatchObject({ status: 'PASS', reads: 'depth+masks', failedFrames: 0 });
    expect(j.files.gateView).toBe('gate-pack/');
  });
});

describe('a reading the shape gate did not give', () => {
  const gate = (data: Record<string, unknown>): Parameters<typeof shapeNumbersOf>[0] => ({ id: 'shape', status: 'PASS', measured: 'm', rule: 'r', detail: [], data: data as never });
  const whole = { frames: 5, failedFrames: 0, worstCorrelation: 0.7, worstFrame: 2, medianCorrelation: 0.8 };

  it('is not recorded as a correlation of 0', () => {
    expect(shapeNumbersOf(gate(whole), 0.65, null, 'masks')).toMatchObject({ worstCorrelation: 0.7, worstFrame: 2, medianCorrelation: 0.8 });
    expect(shapeNumbersOf(gate({ ...whole, worstCorrelation: 0 }), 0.65, null, 'masks').worstCorrelation).toBe(0);
    for (const key of ['worstCorrelation', 'worstFrame', 'medianCorrelation']) {
      const { [key]: _gone, ...rest } = whole as Record<string, number>;
      expect(() => shapeNumbersOf(gate(rest), 0.65, null, 'masks'), key).toThrow(new RegExp(`${key}: not measured`));
      expect(() => shapeNumbersOf(gate({ ...whole, [key]: Number.NaN }), 0.65, null, 'masks'), key).toThrow(/not measured/);
    }
  });

  it('is not read back from a neural:run report as 0 either', async () => {
    const dir = join(root, 'Run-18');
    await mkdir(dir, { recursive: true });
    const gateOf = (extra: object) => ({ status: 'FAIL', minCorrelation: 0.65, failedFrames: 1, correlations: [0.8, 0.5], ...extra });
    await writeFile(join(dir, 'report.json'), JSON.stringify({ kind: 'neural-run', seed: 1, gate: gateOf({ worstCorrelation: null, worstFrame: null, medianCorrelation: null }) }));
    await expect(neuralPassOf(dir)).rejects.toThrow(/Run-18: the run's gate has no worstCorrelation, worstFrame, medianCorrelation: not measured/);
    await writeFile(join(dir, 'report.json'), JSON.stringify({ kind: 'neural-run', seed: 1, gate: gateOf({ worstCorrelation: 0, worstFrame: 1, medianCorrelation: 0.65 }) }));
    expect((await neuralPassOf(dir)).gates.shape).toMatchObject({ worstCorrelation: 0, worstFrame: 1 });
  });
});

describe('the record of a neural:run', () => {
  it('is read from its report', async () => {
    const dir = join(root, 'Run-17');
    await mkdir(dir, { recursive: true });
    const report = {
      kind: 'neural-run', seed: 5, request: { fps: 16, model: { id: 'wan2.2-fun-control-14b' } },
      gate: { status: 'FAIL', minCorrelation: 0.65, ownMargin: 0.1, failedFrames: 3, failedFramesRelative: 1, worstCorrelation: 0.52, worstFrame: 110, medianCorrelation: 0.81, correlations: [0.8, 0.7, 0.52, 0.9, 0.81],
        sky: { lumaOver: 30, overShare: 0.05, framesRead: 5, medianShare: 0.01, worstShare: 0.2, worstFrame: 110, framesOver: 1, shares: [] } },
      files: { film: 'output.mp4', frames: 'frames/' },
    };
    await writeFile(join(dir, 'report.json'), JSON.stringify(report));
    const r = await neuralPassOf(dir, { video: 'https://media.example/run-17.mp4' });
    expect(r).toEqual({
      id: 'run-17', model: 'wan2.2-fun-control-14b', seed: 5, video: 'https://media.example/run-17.mp4',
      gates: {
        shape: { status: 'FAIL', frames: 5, bar: 0.65, ownMargin: 0.1, failedFrames: 3, failedFramesRelative: 1, worstCorrelation: 0.52, worstFrame: 110, medianCorrelation: 0.81, reads: 'depth+masks' },
        sky: { framesRead: 5, medianShare: 0.01, worstShare: 0.2, worstFrame: 110, framesOver: 1 },
      },
    });
    expect(runProblems(r)).toEqual([]);
    expect(runProblems({ ...r, control: 'none' })).toEqual([]);
    expect(runProblems({ ...r, control: '' })).toEqual(['run run-17: control names what steered the run (depth, edges, masks, none or another name)']);
    const scene: SceneWithNeural = { id: 's01', artifacts: [{ id: 'pack', kind: 'data', title: 'Pack', src: 'packs/p' }], neural: [{ id: 'p1', adapter: 'fake', controlPack: 'pack', packRendered: { paramsHash: 'abc', draftVersion: 4 }, runs: [{ ...r, control: 'depth' }] }] };
    expect(neuralProblems(scene)).toEqual([]);
    expect(neuralProblems({ ...scene, neural: [{ ...scene.neural![0]!, packRendered: { paramsHash: '', draftVersion: 1.5 } }] })).toEqual([
      'scene s01, pass p1: packRendered has no paramsHash',
      'scene s01, pass p1: packRendered.draftVersion is a count',
    ]);
  });
});

describe('the pass command', () => {
  it('lists the adapters, runs a pass, prints a record, and says what is missing', async () => {
    const lines: string[] = [];
    const errs: string[] = [];
    const say = (l: string): void => void lines.push(l);
    const err = (l: string): void => void errs.push(l);
    expect(await passMain(['--list-adapters'], say, err)).toBe(0);
    expect(lines.map((l) => l.split(':')[0])).toEqual(['comfy-wan', 'fake', 'fake-ends', 'replicate', 'runway', 'topaz']);
    expect(lines.find((l) => l.startsWith('replicate:'))).toContain('REPLICATE_API_TOKEN in the environment or the keys file');
    lines.length = 0;
    expect(await passMain(['--', '--pack', flat, '--adapter', 'fake', '--out', join(root, 'cli-run'), '--seed', '4', '--no-video', '--json'], say, err)).toBe(0);
    expect(JSON.parse(lines.join('\n'))).toMatchObject({ id: 'fake-s4', seed: 4, gates: { shape: { status: 'PASS' } } });
    lines.length = 0;
    expect(await passMain(['--pack', flat, '--adapter', 'fake', '--out', join(root, 'cli-moved'), '--shift-px', '30', '--no-video'], say, err)).toBe(1);
    expect(lines.at(-1)).toMatch(/^FAIL: fake-s1/);
    lines.length = 0;
    expect(await passMain(['--record', join(root, 'cli-run'), '--run-id', 'renamed'], say, err)).toBe(0);
    expect(JSON.parse(lines.join('\n'))).toMatchObject({ id: 'renamed', seed: 4 });
    expect(await passMain(['--adapter', 'fake', '--out', join(root, 'x')], say, err)).toBe(2);
    expect(errs.at(-1)).toMatch(/^--pack <dir> is required/);
    expect(await passMain(['--pack', flat, '--adapter', 'gpt', '--out', join(root, 'x')], say, err)).toBe(2);
    expect(errs.at(-1)).toMatch(/no adapter "gpt"/);
  });
});

const ffmpeg = spawnSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
const why = ffmpeg.error || ffmpeg.status !== 0 ? 'ffmpeg is not on the PATH' : !ffmpeg.stdout.includes('libx264') ? 'this ffmpeg has no libx264 encoder' : null;
if (why !== null && process.env[REQUIRE_RENDER]) throw new Error(`${REQUIRE_RENDER} is set, so the comfy-wan test may not skip, but ${why}.`);

describe.skipIf(why !== null)('comfy-wan against a fake ComfyUI', () => {
  it('sends one job, reads the frames back, asks the worker to free the card, and the checks read them', async () => {
    const frames = (await Promise.all(Array.from({ length: N }, (_, i) => readFile(join(deep, 'frames', `f${String(100 + i).padStart(4, '0')}.png`))))).map((b) => new Uint8Array(b));
    const fake = await startFakeComfy({ frames: () => frames, pollsUntilDone: 1 });
    try {
      const out = join(root, 'run-comfy');
      const j = await runPass({ pack: deep, adapter: 'comfy-wan', adapterConfig: { url: fake.url, pollMs: 5 }, out, seed: 2 });
      expect(fake.prompts).toHaveLength(1);
      expect(fake.requests.filter((r) => r === 'POST /free')).toHaveLength(1);
      expect(fake.requests.at(-1)).toBe('POST /free');
      expect(j.notes.join(' ')).toMatch(/asked the worker to free the card/);
      expect(j.record).toMatchObject({ id: 'comfy-wan-s2', model: PROFILES['5b'].id, video: 'output.mp4' });
      expect(j.record.gates.shape.status).toBe('PASS');
      expect(await exists(join(out, 'output.mp4'))).toBe(true);
      expect(await exists(join(out, 'adapter', 'control.mp4'))).toBe(true);
      await expect(runPass({ pack: flat, adapter: 'comfy-wan', adapterConfig: { url: fake.url, pollMs: 5, free: false }, out: join(root, 'run-comfy-2d'), seed: 2, video: false })).resolves.toMatchObject({ record: { gates: { shape: { reads: 'masks' } } } });
      expect(fake.requests.filter((r) => r === 'POST /free')).toHaveLength(1);
    } finally {
      await fake.close();
    }
    const eight = join(root, 'pack-8');
    await writeControlPack(eight, pack2d(8));
    await expect(runPass({ pack: eight, adapter: 'comfy-wan', adapterConfig: { url: 'http://127.0.0.1:9' }, out: join(root, 'run-8'), seed: 1, video: false })).rejects.toThrow(/4k \+ 1 frames/);
  });
});

describe('a model plugged in as one file', () => {
  const KEY = 'EXAMPLE_VIDEO_KEY';
  const secret = 'recorded-test-key-0001';
  afterAll(() => {
    delete process.env[KEY];
  });

  it('is refused without its key, runs on recorded answers with it, and keeps the key off the record', async () => {
    expect(await loadAdapters(fileURLToPath(new URL('./fixtures/adapters/', import.meta.url)))).toEqual(['example-cloud']);
    expect((await adapterOf('example-cloud')).describe()).toMatchObject({ needs: 'api-key', needsEnv: [KEY] });
    const p = await readControlPack(flat);
    const clip = packFakeClip(await Promise.all(p.written.map(async (n) => rgbaOf(decodePng(await readFile(join(flat, 'frames', `f${String(n).padStart(4, '0')}.png`)))))));
    const service = await recorded({
      'POST /v1/jobs': [{ status: 201, json: { id: 'job-7' } }],
      'GET /v1/jobs/job-7': [{ status: 200, json: { status: 'queued' } }, { status: 200, json: { status: 'running' } }, { status: 200, json: { status: 'done', video: '/v1/files/job-7.mp4' } }],
      'GET /v1/files/job-7.mp4': [{ status: 200, body: clip }],
    });
    try {
      delete process.env[KEY];
      const out = join(root, 'run-cloud');
      await expect(runPass({ pack: flat, adapter: 'example-cloud', adapterConfig: { url: service.url, pollMs: 5 }, out, seed: 5, video: false })).rejects.toThrow(/example-cloud: no key: set EXAMPLE_VIDEO_KEY in the environment/);
      expect(service.asked).toEqual([]);

      process.env[KEY] = secret;
      const j = await runPass({ pack: flat, adapter: 'example-cloud', adapterConfig: { url: service.url, pollMs: 5 }, out, seed: 5, video: false });
      expect(service.asked.map((a) => a.what)).toEqual(['POST /v1/jobs', 'GET /v1/jobs/job-7', 'GET /v1/jobs/job-7', 'GET /v1/jobs/job-7', 'GET /v1/files/job-7.mp4']);
      expect(service.asked.every((a) => a.auth === `Bearer ${secret}`)).toBe(true);
      expect(j.record).toMatchObject({ id: 'example-cloud-s5', model: 'example-video-1', seed: 5 });
      expect(j.record.gates.shape.status).toBe('PASS');
      expect(j.adapter).toMatchObject({ id: 'example-cloud', needsEnv: [KEY] });
      expect(JSON.parse(await readFile(join(out, 'adapter', 'job.json'), 'utf8'))).toMatchObject({ adapter: 'example-cloud', job: { id: 'job-7' } });
      for (const file of [join(out, 'run.json'), join(out, 'adapter', 'job.json')]) expect(await readFile(file, 'utf8')).not.toContain(secret);
    } finally {
      await service.close();
    }

    const failing = await recorded({ 'POST /v1/jobs': [{ status: 201, json: { id: 'job-8' } }], 'GET /v1/jobs/job-8': [{ status: 200, json: { status: 'failed', error: 'the prompt was refused' } }] });
    try {
      await expect(runPass({ pack: flat, adapter: 'example-cloud', adapterConfig: { url: failing.url, pollMs: 5 }, out: join(root, 'run-cloud-failed'), seed: 5, video: false })).rejects.toThrow(/example-cloud: the job failed: the prompt was refused/);
    } finally {
      await failing.close();
    }
  });
});
