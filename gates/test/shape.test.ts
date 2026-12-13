/**
 * The shape gate: the judgement on made-up shapes, the controls a model's output could be, and the reading side on a pack written to
 * disk. No GPU, no model, no city package: a scene of discs stands in for the city (shape-scene.ts). The measured numbers for the
 * city's own frames, at the size the live run uses, are in the neural chapter's tests and README; the bounds here hold the gate's
 * behaviour, not a reading, so they leave a wide margin either side of DEFAULTS.shapeCorrMin.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../src/cli.ts';
import { correlation, gateShape, lumaEdges, scoreFrame, soften, truthOf, type FrameShape } from '../src/gates/shape.ts';
import { checkShape, readPack } from '../src/shape-check.ts';
import { DEFAULTS } from '../src/thresholds.ts';
import { blurred, FAR, grayPng, H, mirrored, NEAR, noise, regraded, scene, shifted, W, writePack } from './shape-scene.ts';

const TH = DEFAULTS.shapeCorrMin;
const SEEDS = [1, 2, 3];

const truthOfScene = (s: ReturnType<typeof scene>) => truthOf({ width: W, height: H, depth: s.depth, ids: s.ids, near: NEAR, far: FAR, skyId: 0 }, DEFAULTS.shapeDepthJump);
const score = (s: ReturnType<typeof scene>, luma: Uint8Array): number => scoreFrame(0, truthOfScene(s), luma).correlation;

describe('the geometry edges of a pack frame', () => {
  const w = 8;
  const h = 4;
  const code = (z: number): number => 1 + Math.round((Math.log(z / NEAR) / Math.log(FAR / NEAR)) * 65534);
  const at = (edges: Uint8Array, x: number, y: number): number => edges[y * w + x]!;

  it('marks both sides of an id boundary, and the sky silhouette is one', () => {
    const ids = new Uint8Array(w * h);
    const depth = new Uint16Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 4; x < w; x += 1) { ids[y * w + x] = 3; depth[y * w + x] = code(50); }
    const { edges, solid } = truthOf({ width: w, height: h, depth, ids, near: NEAR, far: FAR, skyId: 0 }, 0.25);
    expect([at(edges, 3, 1), at(edges, 4, 1)]).toEqual([1, 1]);
    expect([at(edges, 1, 1), at(edges, 6, 1)]).toEqual([0, 0]);
    expect([solid[1], solid[6]]).toEqual([0, 1]);
  });

  it('marks a depth jump inside one body, and not a gentle slope', () => {
    const ids = new Uint8Array(w * h).fill(2);
    const depth = new Uint16Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) depth[y * w + x] = x < 4 ? code(10 * 1.01 ** x) : code(100); // 1 % a pixel, then a tenfold step
    const { edges } = truthOf({ width: w, height: h, depth, ids, near: NEAR, far: FAR, skyId: 0 }, 0.25);
    expect([at(edges, 3, 2), at(edges, 4, 2)]).toEqual([1, 1]);
    expect([at(edges, 1, 2), at(edges, 2, 2)]).toEqual([0, 0]);
  });
});

describe('the output edges and the score', () => {
  it('finds a step and not a flat frame, whatever the frame\'s brightness', () => {
    const luma = new Uint8Array(W * H).fill(200);
    expect(lumaEdges(luma, W, H, 4, 0.1).reduce((a, b) => a + b, 0)).toBe(0);
    for (let y = 0; y < H; y += 1) for (let x = W / 2; x < W; x += 1) luma[y * W + x] = 30;
    const edges = lumaEdges(luma, W, H, 4, 0.1);
    expect(edges[(H / 2) * W + W / 2]).toBe(1);
    expect(edges[(H / 2) * W + 20]).toBe(0);
  });

  it('correlates a picture with itself at 1, with its negative at -1, and with nothing at 0', () => {
    const a = soften(Uint8Array.from({ length: 40 * 30 }, (_, i) => (i % 7 === 0 ? 1 : 0)), 40, 30, 1);
    expect(correlation(a, a)).toBeCloseTo(1, 6);
    expect(correlation(a, a.map((v) => -v))).toBeCloseTo(-1, 6);
    expect(correlation(a, new Float32Array(a.length))).toBe(0);
  });
});

describe('controls: what the gate does with pictures it can be given without a model', () => {
  const scenes = SEEDS.map((seed) => ({ seed, s: scene(seed), other: scene(seed + 100) }));

  it('passes the scene\'s own frame, and the same shapes in another look (inverted, dimmed, grained)', () => {
    for (const { seed, s } of scenes) {
      expect(score(s, s.luma), `own, seed ${seed}`).toBeGreaterThan(TH + 0.15);
      expect(score(s, regraded(s.luma, seed)), `regraded, seed ${seed}`).toBeGreaterThan(TH + 0.15);
    }
  });

  it('fails a frame of a different scene, a mirrored frame and a slid frame', () => {
    for (const { seed, s, other } of scenes) {
      expect(score(s, other.luma), `other seed ${seed}`).toBeLessThan(TH - 0.3);
      expect(score(s, mirrored(s.luma)), `mirrored, seed ${seed}`).toBeLessThan(TH - 0.3);
      // 6 px of 640 is the 12 px of 1280 that the live run's pack is made at
      expect(score(s, shifted(s.luma, 6)), `shifted 6 px, seed ${seed}`).toBeLessThan(TH - 0.1);
      expect(score(s, shifted(s.luma, 12)), `shifted 12 px, seed ${seed}`).toBeLessThan(TH - 0.3);
    }
  });

  it('fails a picture blurred to mush, noise, and a black frame', () => {
    for (const { seed, s } of scenes) {
      expect(score(s, blurred(s.luma, 10)), `mush, seed ${seed}`).toBeLessThan(TH - 0.3);
      expect(score(s, noise(seed)), `noise, seed ${seed}`).toBeLessThan(TH - 0.3);
      expect(score(s, new Uint8Array(W * H)), `black, seed ${seed}`).toBeLessThan(TH - 0.3);
    }
  });
});

describe('the gate over a clip', () => {
  const s = scene(1);
  const truth = truthOfScene(s);
  const frame = (n: number, luma: Uint8Array): FrameShape => scoreFrame(n, truth, luma);

  it('passes when every frame holds, and says which one is the worst', () => {
    const r = gateShape({ frames: [frame(0, s.luma), frame(20, regraded(s.luma, 5))], mismatch: null });
    expect(r.id).toBe('shape');
    expect(r.status).toBe('PASS');
    expect(r.data.failedFrames).toBe(0);
    expect(r.detail[0]).toMatch(/^worst: frame \d+/);
  });

  it('fails on ONE lost frame, names it, and does not average it away', () => {
    const frames = [frame(0, s.luma), frame(20, s.luma), frame(40, mirrored(s.luma)), frame(60, s.luma), frame(80, s.luma)];
    const r = gateShape({ frames, mismatch: null });
    expect(r.status).toBe('FAIL');
    expect(r.data.failedFrames).toBe(1);
    expect(r.data.worstFrame).toBe(40);
    expect(r.detail.join('\n')).toMatch(/frame 40: correlation/);
    expect(r.data.medianCorrelation as number).toBeGreaterThan(TH); // the median hides it, the worst frame does not
  });

  it('fails closed: no frames, a mismatch, and a score that is not a number', () => {
    expect(gateShape({ frames: [], mismatch: null }).status).toBe('FAIL');
    expect(gateShape({ frames: [], mismatch: 'the clip has 3 frames, the pack 5' }).measured).toMatch(/3 frames/);
    const nan: FrameShape = { frame: 0, correlation: Number.NaN, edges: { recall: 0, precision: 0, f1: 0, truthPixels: 0, outputPixels: 0 } };
    expect(gateShape({ frames: [nan], mismatch: null }).status).toBe('FAIL');
  });

  it('judges by the threshold it is given', () => {
    const frames = [frame(0, shifted(s.luma, 6))];
    expect(gateShape({ frames, mismatch: null }, DEFAULTS).status).toBe('FAIL');
    expect(gateShape({ frames, mismatch: null }, { ...DEFAULTS, shapeCorrMin: 0.3 }).status).toBe('PASS');
  });
});

describe('reading a pack and a clip from disk', () => {
  let dir: string;
  const flight = [0, 20, 40];
  const scenes = flight.map((_, i) => scene(10 + i));

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mml-shape-'));
    await writePack(join(dir, 'pack'), flight.map((frame, i) => ({ frame, scene: scenes[i]! })));
    const clip = async (name: string, lumas: Uint8Array[]): Promise<string> => {
      const d = join(dir, name);
      await mkdir(d, { recursive: true });
      for (let i = 0; i < lumas.length; i += 1) await writeFile(join(d, `out_${String(i + 1).padStart(5, '0')}_.png`), grayPng(lumas[i]!));
      return d;
    };
    await clip('good', scenes.map((s, i) => regraded(s.luma, i)));
    await clip('mirrored', scenes.map((s, i) => (i === 1 ? mirrored(s.luma) : s.luma)));
    await clip('short', scenes.slice(0, 2).map((s) => s.luma));
  }, 120_000);
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads the frames the pack holds, in order, with the size and the sky id', async () => {
    const pack = await readPack(join(dir, 'pack'));
    expect(pack.written).toEqual(flight);
    expect([pack.width, pack.height, pack.skyId]).toEqual([W, H, 0]);
  });

  it('passes a clip of PNG frames that keeps the shapes and fails one with a frame mirrored', async () => {
    expect((await checkShape(join(dir, 'good'), join(dir, 'pack'))).status).toBe('PASS');
    const bad = await checkShape(join(dir, 'mirrored'), join(dir, 'pack'));
    expect(bad.status).toBe('FAIL');
    expect(bad.data.worstFrame).toBe(20);
  });

  it('fails a clip with a different number of frames than the pack, and says so', async () => {
    const r = await checkShape(join(dir, 'short'), join(dir, 'pack'));
    expect(r.status).toBe('FAIL');
    expect(r.measured).toMatch(/2 PNG frames, the pack 3/);
  });

  it('reads a film too: a lossless encode of the same frames passes, and a film of another size fails', async () => {
    const ffmpeg = process.env.FFMPEG || 'ffmpeg';
    const film = join(dir, 'good.mp4');
    const make = spawnSync(ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-framerate', '3', '-i', join(dir, 'good', 'out_%05d_.png'), '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', film]);
    expect(make.status, String(make.stderr)).toBe(0);
    expect((await checkShape(film, join(dir, 'pack'))).status).toBe('PASS');
    const small = join(dir, 'small.mp4');
    const shrink = spawnSync(ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-i', film, '-vf', 'scale=320:176', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', small]);
    expect(shrink.status, String(shrink.stderr)).toBe(0);
    const r = await checkShape(small, join(dir, 'pack'));
    expect(r.status).toBe('FAIL');
    expect(r.measured).toMatch(/320x176.*640x352/);
  });

  it('is a command: exit 0 on a pass, 1 on a fail, 2 on misuse, and the JSON carries every frame', async () => {
    const lines: string[] = [];
    const errs: string[] = [];
    const go = (argv: string[]) => run(argv, (l) => lines.push(l), (l) => errs.push(l));
    expect(await go(['shape', join(dir, 'good'), '--pack', join(dir, 'pack')])).toBe(0);
    expect(await go(['shape', join(dir, 'mirrored'), '--pack', join(dir, 'pack'), '--json'])).toBe(1);
    const json = JSON.parse(lines[lines.length - 1]!) as { status: string; gates: Array<{ id: string; data: { perFrame: unknown[] } }> };
    expect(json.status).toBe('FAIL');
    expect(json.gates[0]!.id).toBe('shape');
    expect(json.gates[0]!.data.perFrame).toHaveLength(3);
    expect(await go(['shape', join(dir, 'good')])).toBe(2); // no --pack
    expect(await go(['shape', join(dir, 'good'), '--pack', join(dir, 'nowhere')])).toBe(2);
    expect(await go(['shape', join(dir, 'good'), '--pack', join(dir, 'pack'), '--min-correlation', 'high'])).toBe(2);
    expect(await go(['shape', join(dir, 'mirrored'), '--pack', join(dir, 'pack'), '--min-correlation=-1'])).toBe(0);
  });
});
