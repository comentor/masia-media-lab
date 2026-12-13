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
import { apartTest, correlation, gateShape, lumaEdges, scoreFrame, soften, truthOf, type FrameShape } from '../src/gates/shape.ts';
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

  it('is told by one test of two neighbouring pixels, which a reader of the pack can use to tell one body from the next', () => {
    const s = scene(4);
    const input = { width: W, height: H, depth: s.depth, ids: s.ids, near: NEAR, far: FAR, skyId: 0 };
    const apart = apartTest(input, DEFAULTS.shapeDepthJump);
    const marked = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const p = y * W + x;
        for (const q of [x + 1 < W ? p + 1 : -1, y + 1 < H ? p + W : -1]) if (q >= 0 && apart(p, q)) marked[p] = marked[q] = 1;
      }
    }
    expect(marked).toEqual(truthOf(input, DEFAULTS.shapeDepthJump).edges);
    expect(marked.some((v) => v === 1)).toBe(true);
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

describe('the temporal diagnostic: the same shapes at another frame', () => {
  const a = scene(31);
  const b = scene(32);
  const c = scene(33);
  const [ta, tb, tc] = [truthOfScene(a), truthOfScene(b), truthOfScene(c)];

  it('reads nothing when no neighbours are given, and the judged number is the same when they are', () => {
    const plain = scoreFrame(1, tb, b.luma);
    expect(plain.temporal).toBeUndefined();
    const read = scoreFrame(1, tb, b.luma, DEFAULTS, [{ offset: -1, truth: ta }, { offset: 1, truth: tc }]);
    expect(read.correlation).toBe(plain.correlation);
    expect(read.edges).toEqual(plain.edges);
    expect(read.temporal!.byOffset.map((o) => o.offset)).toEqual([-1, 0, 1]);
    expect(read.temporal!.bestOffset).toBe(0);
  });

  it('says a frame that draws the previous pack frame\'s shapes is a frame early, and that it is not judged any better for it', () => {
    const early = scoreFrame(1, tb, a.luma, DEFAULTS, [{ offset: -2, truth: tc }, { offset: -1, truth: ta }, { offset: 1, truth: tc }]);
    expect(early.correlation).toBeLessThan(TH);
    expect(early.temporal!.bestOffset).toBe(-1);
    expect(early.temporal!.bestCorrelation).toBeGreaterThan(TH + 0.1); // the scene read against its own truth
  });

  it('prefers the frame\'s own pack frame, then the nearer one, when two read the same', () => {
    const tie = scoreFrame(1, ta, a.luma, DEFAULTS, [{ offset: -2, truth: ta }, { offset: -1, truth: ta }, { offset: 1, truth: ta }, { offset: 2, truth: ta }]);
    expect(tie.temporal!.bestOffset).toBe(0);
    const near = scoreFrame(1, tb, a.luma, DEFAULTS, [{ offset: -2, truth: ta }, { offset: -1, truth: ta }, { offset: 1, truth: ta }]);
    expect(near.temporal!.bestOffset).toBe(-1);
  });

  it('is told by the gate in words and in the JSON, and never changes pass or fail', () => {
    const frames = [scoreFrame(0, ta, a.luma, DEFAULTS, [{ offset: 1, truth: tb }]), scoreFrame(20, tb, a.luma, DEFAULTS, [{ offset: -1, truth: ta }, { offset: 1, truth: tc }])];
    const plain = [scoreFrame(0, ta, a.luma), scoreFrame(20, tb, a.luma)];
    const r = gateShape({ frames, mismatch: null });
    const p = gateShape({ frames: plain, mismatch: null });
    expect(r.status).toBe('FAIL');
    expect(r.status).toBe(p.status);
    expect(r.measured).toBe(p.measured);
    expect(r.data.failedFrames).toBe(p.data.failedFrames);
    expect(r.detail.join('\n')).toMatch(/temporal diagnostic, not judged: 1 of 2 frames correlate better.*1 of the 1 frames under 0\.65 reach it/);
    const temporal = r.data.temporal as { radius: number; framesBestElsewhere: number; failedFramesReachingTheBarElsewhere: number; bestOffsets: Record<string, number> };
    expect(temporal).toMatchObject({ radius: 1, framesBestElsewhere: 1, failedFramesReachingTheBarElsewhere: 1, bestOffsets: { '0': 1, '-1': 1 } });
    expect((r.data.perFrame as Array<{ bestOffset?: number }>)[1]!.bestOffset).toBe(-1);
    expect(p.data.temporal).toBeUndefined();
    expect(p.detail.join('\n')).not.toMatch(/temporal/);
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
    await clip('late', [scenes[0]!, scenes[0]!, scenes[1]!].map((s) => s.luma)); // frames 1 and 2 draw the pack frame before their own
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

  it('reads a clip against its neighbours when asked, and judges it the same either way', async () => {
    const plain = await checkShape(join(dir, 'late'), join(dir, 'pack'));
    const read = await checkShape(join(dir, 'late'), join(dir, 'pack'), { temporalRadius: 1 });
    expect(plain.status).toBe('FAIL');
    expect(read.status).toBe('FAIL');
    expect(read.measured).toBe(plain.measured);
    expect(plain.data.temporal).toBeUndefined();
    const perFrame = read.data.perFrame as Array<{ bestOffset: number; bestCorrelation: number }>;
    expect(perFrame.map((f) => f.bestOffset)).toEqual([0, -1, -1]);
    expect(perFrame.every((f) => f.bestCorrelation > TH + 0.1)).toBe(true);
    expect((read.data.temporal as { failedFramesReachingTheBarElsewhere: number }).failedFramesReachingTheBarElsewhere).toBe(2);
    await expect(checkShape(join(dir, 'late'), join(dir, 'pack'), { temporalRadius: 1.5 })).rejects.toThrow(/whole number/);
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

  it('counts a film\'s frames before decoding it: a film longer than the pack fails without being read whole', async () => {
    const ffmpeg = process.env.FFMPEG || 'ffmpeg';
    const long = join(dir, 'long.mp4');
    const make = spawnSync(ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=3:d=40`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', long]);
    expect(make.status, String(make.stderr)).toBe(0);
    const r = await checkShape(long, join(dir, 'pack'));
    expect(r.status).toBe('FAIL');
    expect(r.measured).toMatch(/120 frames, the pack 3/);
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
    expect(await go(['shape', join(dir, 'good'), '--pack', join(dir, 'pack'), '--temporal', '1.5'])).toBe(2);
    expect(await go(['shape', join(dir, 'good'), '--pack', join(dir, 'pack'), '--temporal', '-1'])).toBe(2);
    lines.length = 0;
    expect(await go(['shape', join(dir, 'late'), '--pack', join(dir, 'pack'), '--temporal', '2', '--json'])).toBe(1);
    const read = JSON.parse(lines[lines.length - 1]!) as { gates: Array<{ data: { temporal: { radius: number } } }> };
    expect(read.gates[0]!.data.temporal.radius).toBe(2);
    expect(await go(['shape', join(dir, 'mirrored'), '--pack', join(dir, 'pack'), '--min-correlation=-1'])).toBe(0);
  });
});
