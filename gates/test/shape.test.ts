/**
 * The shape gate: the judgement on made-up shapes, the controls a model's output could be, and the reading side on a pack written to
 * disk. No GPU, no model, no city package: a scene of discs stands in for the city (shape-scene.ts). The measured numbers for the
 * city's own frames, at the size the live run uses, are in the neural chapter's tests and README; the bounds here hold the gate's
 * behaviour, not a reading, so they leave a wide margin either side of DEFAULTS.shapeCorrMin.
 */
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../src/cli.ts';
import { apartTest, barFor, bodiesOf, bodyRecall, clearSky, correlation, edgeStrength, gateShape, lumaEdges, scoreFrame, skyReading, soften, truthOf, type FrameShape } from '../src/gates/shape.ts';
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

describe('the pack\'s own reading as the bar, frame by frame', () => {
  const edges = { recall: 0, precision: 0, f1: 0, truthPixels: 0, outputPixels: 0 };
  const at = (frame: number, correlation: number): FrameShape => ({ frame, correlation, edges });
  // the pack's own render reads 0.61 on frame 1 (its densest frame) and well on the rest
  const own = [0.95, 0.61, 0.95];

  it('holds a frame to the lower of the bar and its own reading less the margin, and never above the bar', () => {
    expect(barFor(undefined)).toBe(TH);
    expect(barFor(0.95)).toBe(TH);
    expect(barFor(0.75)).toBeCloseTo(TH, 9);
    expect(barFor(0.61)).toBeCloseTo(0.51, 9);
    expect(barFor(Number.NaN)).toBe(TH);
    expect(barFor(Number.POSITIVE_INFINITY)).toBe(TH);
    expect(barFor(0.61, { ...DEFAULTS, shapeOwnMargin: 0.2 })).toBeCloseTo(0.41, 9);
    expect(barFor(0.61, { ...DEFAULTS, shapeCorrMin: 0.5 })).toBeCloseTo(0.5, 9);
  });

  it('passes a frame in the band between the relaxed bar and the plain one, and still counts it under the plain bar', () => {
    const frames = [at(0, 0.9), at(1, 0.58), at(2, 0.9)]; // 0.58 is under 0.65 and over 0.61 less 0.1
    const r = gateShape({ frames, mismatch: null, own });
    expect(r.status).toBe('PASS');
    expect(r.data.failedFrames).toBe(1);
    expect(r.data.failedFramesRelative).toBe(0);
    expect(r.data.own).toEqual({ margin: DEFAULTS.shapeOwnMargin, framesRead: 3, framesRelaxed: 1 });
    expect(r.measured).toMatch(/1 below 0\.65 \(0 below the lower of that and the pack's own reading less 0\.1\)/);
    expect(r.rule).toMatch(/pack's own render/);
    const rows = r.data.perFrame as Array<{ own?: number | null; bar?: number }>;
    expect(rows.map((f) => f.own)).toEqual(own);
    expect(rows.map((f) => f.bar)).toEqual([TH, 0.51, TH]);
    // without the reading the same frames fail, which is what the plain bar says of them
    const plain = gateShape({ frames, mismatch: null });
    expect(plain.status).toBe('FAIL');
    expect(plain.data.failedFrames).toBe(1);
  });

  it('fails a frame under its own relaxed bar, names the bar and the reading, and keeps both counts', () => {
    const frames = [at(0, 0.9), at(1, 0.45), at(2, 0.58)]; // frame 1 is under 0.61 less 0.1, frame 2 under the plain bar of a frame the pack's render reads well on
    const r = gateShape({ frames, mismatch: null, own });
    expect(r.status).toBe('FAIL');
    expect(r.data.failedFrames).toBe(2);
    expect(r.data.failedFramesRelative).toBe(2);
    expect(r.detail.join('\n')).toMatch(/frame 1: correlation 0\.45 .* - below 0\.51 \(the pack's own 0\.61 less 0\.1\)/);
    expect(r.detail.join('\n')).toMatch(/frame 2: correlation 0\.58 .* - below 0\.65(\n|$)/);
    expect(r.detail.join('\n')).toMatch(/1 of 3 frames are held to its reading less 0\.1/);
  });

  it('counts fewer frames under the relative rule than under the plain one when the pack\'s own render falls under the bar', () => {
    const frames = [at(0, 0.9), at(1, 0.55), at(2, 0.9)];
    const r = gateShape({ frames, mismatch: null, own });
    expect([r.data.failedFrames, r.data.failedFramesRelative, r.status]).toEqual([1, 0, 'PASS']);
  });

  it('judges a frame without a reading at the plain bar, and a frame that is not a number is never a pass', () => {
    const frames = [at(0, 0.58), at(1, 0.58), at(2, Number.NaN)];
    const r = gateShape({ frames, mismatch: null, own: [Number.NaN, 0.61, 0.61] });
    expect(r.status).toBe('FAIL');
    expect(r.data.failedFrames).toBe(3); // all three are under the plain bar, the NaN included
    expect(r.data.failedFramesRelative).toBe(2); // frame 0 has no reading and keeps the plain bar, frame 1 clears its own, the NaN fails whatever its bar is
    expect(r.data.own).toMatchObject({ framesRead: 2, framesRelaxed: 2 });
    expect((r.data.perFrame as Array<{ own: number | null }>)[0]!.own).toBeNull();
    expect(r.detail.join('\n')).toMatch(/frame 0: .* - below 0\.65(\n|$)/);
  });

  it('refuses a reading of another length, and without one it is the plain rule with no new fields', () => {
    const frames = [at(0, 0.9), at(1, 0.9)];
    const r = gateShape({ frames, mismatch: null, own: [0.9] });
    expect(r.status).toBe('FAIL');
    expect(r.measured).toMatch(/own reading has 1 frames, the clip 2/);
    const plain = gateShape({ frames, mismatch: null });
    expect(plain.status).toBe('PASS');
    expect(plain.data).not.toHaveProperty('failedFramesRelative');
    expect(plain.data).not.toHaveProperty('own');
    expect((plain.data.perFrame as Array<Record<string, unknown>>)[0]).not.toHaveProperty('bar');
    expect(plain.rule).not.toMatch(/pack's own render/);
    expect(plain.measured).not.toMatch(/pack's own/);
  });

  it('judges by the margin and the bar it is given', () => {
    const frames = [at(0, 0.9), at(1, 0.45), at(2, 0.9)];
    expect(gateShape({ frames, mismatch: null, own }, DEFAULTS).status).toBe('FAIL');
    expect(gateShape({ frames, mismatch: null, own }, { ...DEFAULTS, shapeOwnMargin: 0.2 }).status).toBe('PASS'); // 0.61 less 0.2 is 0.41
    expect(gateShape({ frames, mismatch: null, own }, { ...DEFAULTS, shapeOwnMargin: 0 }).data.failedFramesRelative).toBe(1);
  });

  it('does not let the reading rescue a lost frame: a mirrored frame of a scene the pack renders well fails either way', () => {
    const s = scene(1);
    const truth = truthOfScene(s);
    const ownReading = scoreFrame(0, truth, s.luma).correlation;
    expect(ownReading).toBeGreaterThan(TH + 0.1); // the pack's own render clears the bar on this scene, so its bar stays the plain one
    const frames = [scoreFrame(0, truth, mirrored(s.luma))];
    const r = gateShape({ frames, mismatch: null, own: [ownReading] });
    expect(r.status).toBe('FAIL');
    expect(r.data.failedFramesRelative).toBe(r.data.failedFrames);
  });

  it('keeps the temporal diagnostic on the plain bar, so that it reads as it did', () => {
    const frames: FrameShape[] = [{ ...at(0, 0.58), temporal: { byOffset: [{ offset: 0, correlation: 0.58 }, { offset: 1, correlation: 0.7 }], bestOffset: 1, bestCorrelation: 0.7 } }];
    const r = gateShape({ frames, mismatch: null, own: [0.61] });
    expect(r.status).toBe('PASS');
    expect(r.data.temporal).toMatchObject({ failedFramesReachingTheBarElsewhere: 1 });
    expect(r.detail.join('\n')).toMatch(/1 of the 1 frames under 0\.65 reach it/);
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

describe('two diagnostics that are not judged: how hard the edges are, and which bodies were lost', () => {
  const inputOf = (s: ReturnType<typeof scene>) => ({ width: W, height: H, depth: s.depth, ids: s.ids, near: NEAR, far: FAR, skyId: 0 });
  const code = (z: number): number => 1 + Math.round((Math.log(z / NEAR) / Math.log(FAR / NEAR)) * 65534);

  it('cuts a pack frame into bodies: one id and no depth jump, the sky never one, a step inside one id two', () => {
    const w = 12;
    const h = 4;
    const ids = new Uint8Array(w * h);
    const depth = new Uint16Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 2; x < 10; x += 1) {
        ids[y * w + x] = 5;
        depth[y * w + x] = x < 6 ? code(10 * 1.01 ** x) : code(100 * 1.01 ** x); // a gentle slope, then a tenfold step at x = 6
      }
    }
    const b = bodiesOf({ width: w, height: h, depth, ids, near: NEAR, far: FAR, skyId: 0 }, 0.25);
    expect(b.count).toBe(2);
    expect([b.labels[0], b.labels[1]]).toEqual([0, 0]);
    expect(b.labels[1 * w + 2]).not.toBe(b.labels[1 * w + 6]);
    expect([...b.areas.slice(1)].sort()).toEqual([16, 16]);
    expect(b.labels[1 * w + 2]).toBe(b.labels[2 * w + 5]);
  });

  it('reads the render itself as hard as the render, and a flatter, blurrier or slid picture as less so', () => {
    for (const seed of SEEDS) {
      const s = scene(seed);
      const { edges } = truthOfScene(s);
      const at = (luma: Uint8Array): number => edgeStrength(luma, s.luma, edges, W, H).ratio;
      expect(at(s.luma), `own, seed ${seed}`).toBeCloseTo(1, 6);
      expect(edgeStrength(s.luma, s.luma, edges, W, H).pixels).toBe(edges.reduce((a, b) => a + b, 0));
      expect(at(regraded(s.luma, seed)), `regraded to 0.6 of the contrast, seed ${seed}`).toBeGreaterThan(0.5);
      expect(at(regraded(s.luma, seed)), `regraded, seed ${seed}`).toBeLessThan(0.7);
      expect(at(blurred(s.luma, 2)), `blurred, seed ${seed}`).toBeLessThan(0.55);
      expect(at(shifted(s.luma, 12)), `slid, seed ${seed}`).toBeLessThan(0.3);
      expect(at(new Uint8Array(W * H)), `black, seed ${seed}`).toBe(0);
      // the reading is about hardness along the geometry, not about where the picture's own edges are: noise is hard everywhere
      expect(at(noise(seed)), `noise, seed ${seed}`).toBeGreaterThan(0.3);
    }
  });

  it('counts the bodies of a size, says how many keep their outline, and names a lost one', () => {
    for (const seed of SEEDS) {
      const s = scene(seed);
      const bodies = bodiesOf(inputOf(s), DEFAULTS.shapeDepthJump);
      const out = lumaEdges(s.luma, W, H, DEFAULTS.shapeMinStep, DEFAULTS.shapeRelativeStep);
      const own = bodyRecall(bodies, out, 16, 3);
      expect(own.count, `seed ${seed}`).toBeGreaterThan(40);
      expect(own.kept / own.count, `own, seed ${seed}`).toBeGreaterThan(0.9);
      expect(own.medianRecall!, `own, seed ${seed}`).toBeGreaterThan(0.9);
      expect(bodyRecall(bodies, out, 40, 3).count).toBeLessThan(own.count); // a larger floor leaves fewer bodies
      expect(bodyRecall(bodies, out, 1000, 3)).toMatchObject({ count: 0, kept: 0, medianRecall: null, worstRecall: null });

      // one body wiped out of the picture, with a margin wider than the tolerance: that one is lost and the rest are not
      let big = 1;
      for (let l = 1; l <= bodies.count; l += 1) if (bodies.areas[l]! > bodies.areas[big]!) big = l;
      const box = { x0: W, x1: 0, y0: H, y1: 0 };
      for (let p = 0; p < bodies.labels.length; p += 1) {
        if (bodies.labels[p] !== big) continue;
        const [x, y] = [p % W, Math.floor(p / W)];
        box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
      }
      const wiped = Uint8Array.from(s.luma);
      for (let y = Math.max(0, box.y0 - 8); y <= Math.min(H - 1, box.y1 + 8); y += 1) for (let x = Math.max(0, box.x0 - 8); x <= Math.min(W - 1, box.x1 + 8); x += 1) wiped[y * W + x] = 128;
      const lost = bodyRecall(bodies, lumaEdges(wiped, W, H, DEFAULTS.shapeMinStep, DEFAULTS.shapeRelativeStep), 16, 3);
      expect(lost.count).toBe(own.count);
      expect(lost.kept, `one wiped, seed ${seed}`).toBeLessThan(own.kept);
      expect(lost.worstRecall!, `one wiped, seed ${seed}`).toBeLessThan(0.1);
    }
  });

  it('keeps few of the bodies of a mirrored, slid or blurred picture, none of a black one, and is not fooled by a flat one only', () => {
    for (const seed of SEEDS) {
      const s = scene(seed);
      const bodies = bodiesOf(inputOf(s), DEFAULTS.shapeDepthJump);
      const kept = (luma: Uint8Array): number => {
        const r = bodyRecall(bodies, lumaEdges(luma, W, H, DEFAULTS.shapeMinStep, DEFAULTS.shapeRelativeStep), 16, 3);
        return r.kept / r.count;
      };
      expect(kept(mirrored(s.luma)), `mirrored, seed ${seed}`).toBeLessThan(0.3);
      expect(kept(shifted(s.luma, 12)), `slid, seed ${seed}`).toBeLessThan(0.5);
      expect(kept(blurred(s.luma, 10)), `mush, seed ${seed}`).toBeLessThan(0.3);
      expect(kept(new Uint8Array(W * H)), `black, seed ${seed}`).toBe(0);
      // recall alone: a picture with edges everywhere has every outline in it. Which is why this is a reading and not a judge.
      expect(kept(noise(seed)), `noise, seed ${seed}`).toBeGreaterThan(0.9);
    }
  });

  it('is told by the gate in words and in the JSON, and never changes pass or fail', () => {
    const s = scene(41);
    const truth = truthOfScene(s);
    const bodies = bodiesOf(inputOf(s), DEFAULTS.shapeDepthJump);
    const extras = { strength: { packLuma: s.luma }, bodies: { bodies, minPx: 16 } };
    const frames = [scoreFrame(0, truth, s.luma, DEFAULTS, [], extras), scoreFrame(20, truth, mirrored(s.luma), DEFAULTS, [], extras)];
    const plain = [scoreFrame(0, truth, s.luma), scoreFrame(20, truth, mirrored(s.luma))];
    const r = gateShape({ frames, mismatch: null });
    const p = gateShape({ frames: plain, mismatch: null });
    expect(r.status).toBe('FAIL');
    expect(r.status).toBe(p.status);
    expect(r.measured).toBe(p.measured);
    expect(r.detail.join('\n')).toMatch(/edge strength, not judged: .* of the pack render's \(median of 2 frames; lowest 0\.\d+ at frame 20\)/);
    expect(r.detail.join('\n')).toMatch(/bodies of 16 px or more, not judged: \d+ of \d+ .* keep half their outline or more; the frame that keeps the fewest, 20, keeps/);
    const strength = r.data.strength as { medianRatio: number; lowestRatio: number; lowestFrame: number };
    expect(strength.lowestFrame).toBe(20);
    expect(strength.lowestRatio).toBeLessThan(0.3);
    expect(r.data.bodies).toMatchObject({ minPx: 16, fewestKeptFrame: 20 });
    const rows = r.data.perFrame as Array<{ strengthRatio?: number; bodies?: number; bodiesKept?: number }>;
    expect(rows[0]!.strengthRatio).toBe(1);
    expect(rows[1]!.bodiesKept!).toBeLessThan(rows[0]!.bodiesKept!);
    expect(p.data.strength).toBeUndefined();
    expect(p.data.bodies).toBeUndefined();
    expect(p.detail.join('\n')).not.toMatch(/edge strength|bodies of/);
  });
});

describe('the sky diagnostic: is the sky still sky (a colour reading, never judged)', () => {
  const s = scene(51);
  const clear = clearSky(s.ids, W, H, 0, 3);
  const withSky = (value: number): Uint8Array => Uint8Array.from(s.luma, (v, i) => (s.ids[i] === 0 ? value : v));
  const nSky = clear.reduce((n, v) => n + v, 0);

  it('keeps the pixels a box of the radius round which holds nothing but sky, and the picture\'s border is not a body', () => {
    const brute = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        let only = 1;
        for (let dy = -2; dy <= 2 && only; dy += 1) for (let dx = -2; dx <= 2; dx += 1) if (y + dy >= 0 && y + dy < H && x + dx >= 0 && x + dx < W && s.ids[(y + dy) * W + x + dx] !== 0) { only = 0; break; }
        brute[y * W + x] = only;
      }
    }
    expect(clearSky(s.ids, W, H, 0, 2)).toEqual(brute);
    expect(clear.reduce((n, v) => n + v, 0)).toBeLessThan(s.ids.filter((id) => id === 0).length); // a wider box keeps fewer
    expect(nSky).toBeGreaterThan(W * H * 0.05);
    const bare = new Uint8Array(W * H); // all sky: the border does not shrink it
    expect(clearSky(bare, W, H, 0, 3).every((v) => v === 1)).toBe(true);
    expect(clearSky(new Uint8Array(W * H).fill(4), W, H, 0, 3).every((v) => v === 0)).toBe(true);
  });

  it('reads a black sky as none lit, a lit sky as all, one half lit as that half, and a frame with no sky as null', () => {
    expect(skyReading(withSky(0), clear, 30)).toEqual({ pixels: nSky, lit: 0, share: 0 });
    expect(skyReading(withSky(200), clear, 30)).toEqual({ pixels: nSky, lit: nSky, share: 1 });
    const right = Uint8Array.from(s.luma, (v, i) => (s.ids[i] === 0 && i % W >= W / 2 ? 200 : v));
    const inRight = clear.reduce((n, v, i) => n + (v && i % W >= W / 2 ? 1 : 0), 0);
    expect(skyReading(right, clear, 30)).toEqual({ pixels: nSky, lit: inRight, share: inRight / nSky });
    expect(skyReading(withSky(0), new Uint8Array(W * H), 30)).toEqual({ pixels: 0, lit: 0, share: null });
  });

  it('draws the line at the constant, and says in the code what it cannot tell: a navy sky from a black one, and the pack\'s render as a reference', () => {
    expect(skyReading(withSky(30), clear, 30).share).toBe(0); // brighter than, not as bright as
    expect(skyReading(withSky(31), clear, 30).share).toBe(1);
    expect(skyReading(withSky(25), clear, 30).share).toBe(0); // dark navy reads as unlit, like black
    expect(skyReading(withSky(80), clear, 30).share).toBe(1); // a render whose sky has stars or an aurora in it reads as lit: it is no reference for a black sky
  });

  it('is told by the gate in words and in the JSON, and never changes pass or fail', () => {
    const truth = truthOfScene(s);
    const extras = { sky: { clear } };
    const lit = withSky(120);
    const frames = [scoreFrame(0, truth, s.luma, DEFAULTS, [], extras), scoreFrame(20, truth, lit, DEFAULTS, [], extras)];
    const plain = [scoreFrame(0, truth, s.luma), scoreFrame(20, truth, lit)];
    const r = gateShape({ frames, mismatch: null });
    const p = gateShape({ frames: plain, mismatch: null });
    expect(r.status).toBe(p.status);
    expect(r.measured).toBe(p.measured);
    expect(r.detail.join('\n')).toMatch(/sky, not judged: of the pixels the pack marks as sky \(kept 0\.5 % of the width clear of any other id\) 0\.5 are brighter than 30 in the output at the median frame and 1 at the frame with the most \(20\); 1 of 2 frames have more than 0\.1 of them lit\. A dark navy sky reads as unlit at that constant, and the pack's own render is no reference/);
    expect(r.data.sky).toEqual({ lumaOver: 30, overShare: 0.1, framesRead: 2, medianShare: 0.5, worstShare: 1, worstFrame: 20, framesOver: 1 });
    expect((r.data.perFrame as Array<{ skyShare?: number }>).map((row) => row.skyShare)).toEqual([0, 1]);
    expect(p.data.sky).toBeUndefined();
    expect(p.detail.join('\n')).not.toMatch(/sky, not judged/);
    expect((p.data.perFrame as Array<{ skyShare?: number }>)[0]!.skyShare).toBeUndefined();
  });

  it('says so when no frame has a pixel of sky to read, and does not make a share of it', () => {
    const truth = truthOfScene(s);
    const none = { sky: { clear: new Uint8Array(W * H) } };
    const r = gateShape({ frames: [scoreFrame(0, truth, s.luma, DEFAULTS, [], none)], mismatch: null });
    expect(r.detail.join('\n')).toMatch(/sky, not judged: no frame of the pack has a pixel of sky clear of its bodies/);
    expect(r.data.sky).toMatchObject({ framesRead: 0, medianShare: null, worstShare: null, worstFrame: null, framesOver: 0 });
    expect((r.data.perFrame as Array<{ skyShare?: number | null }>)[0]!.skyShare).toBeNull();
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
    await clip('own', scenes.map((s) => s.luma));
    await clip('litsky', scenes.map((s) => Uint8Array.from(s.luma, (v, i) => (s.ids[i] === 0 ? 100 : v)))); // the same shapes, the black sky gone grey
    await clip('mirrored', scenes.map((s, i) => (i === 1 ? mirrored(s.luma) : s.luma)));
    await clip('short', scenes.slice(0, 2).map((s) => s.luma));
    await clip('late', [scenes[0]!, scenes[0]!, scenes[1]!].map((s) => s.luma)); // frames 1 and 2 draw the pack frame before their own
    // a pack whose own render is a poor one (slid 12 px, so it reads far under the bar), and a clip that is that render handed back
    const poor = scenes.map((s) => ({ ...s, luma: shifted(s.luma, 12) }));
    await writePack(join(dir, 'pack-poor'), flight.map((frame, i) => ({ frame, scene: poor[i]! })));
    await clip('poor', poor.map((s) => s.luma));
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

  it('reads the pack\'s own render and its bodies when asked, and judges the clip the same either way', async () => {
    const plain = await checkShape(join(dir, 'mirrored'), join(dir, 'pack'));
    const read = await checkShape(join(dir, 'mirrored'), join(dir, 'pack'), { edgeStrength: true, bodiesPx: 20 });
    expect(read.status).toBe(plain.status);
    expect(read.measured).toBe(plain.measured);
    expect(plain.data.strength).toBeUndefined();
    expect(plain.data.bodies).toBeUndefined();
    const rows = read.data.perFrame as Array<{ strengthRatio: number; bodiesKept: number; bodies: number }>;
    expect(rows.map((f) => f.strengthRatio)).toEqual([1, expect.any(Number), 1]);
    expect(rows[1]!.strengthRatio).toBeLessThan(0.3);
    expect(rows[1]!.bodiesKept).toBeLessThan(rows[0]!.bodiesKept);
    expect(rows[0]!.bodies).toBeGreaterThan(20);
    await expect(checkShape(join(dir, 'mirrored'), join(dir, 'pack'), { bodiesPx: -1 })).rejects.toThrow(/0 or more/);
    // a pack without its beauty frames cannot be read for strength, and says so
    await mkdir(join(dir, 'bare'), { recursive: true });
    await writeFile(join(dir, 'bare', 'manifest.json'), await readFile(join(dir, 'pack', 'manifest.json')));
    await writeFile(join(dir, 'bare', 'camera.json'), await readFile(join(dir, 'pack', 'camera.json')));
    await cp(join(dir, 'pack', 'depth'), join(dir, 'bare', 'depth'), { recursive: true });
    await cp(join(dir, 'pack', 'ids'), join(dir, 'bare', 'ids'), { recursive: true });
    expect((await checkShape(join(dir, 'mirrored'), join(dir, 'bare'))).status).toBe('FAIL');
    await expect(checkShape(join(dir, 'mirrored'), join(dir, 'bare'), { edgeStrength: true })).rejects.toThrow(/no beauty frame f0000\.png/);
  });

  it('reads the sky when asked, and judges the clip the same either way', async () => {
    const plain = await checkShape(join(dir, 'litsky'), join(dir, 'pack'));
    const read = await checkShape(join(dir, 'litsky'), join(dir, 'pack'), { sky: true });
    expect(read.status).toBe(plain.status);
    expect(read.measured).toBe(plain.measured);
    expect(plain.data.sky).toBeUndefined();
    expect(read.data.sky).toMatchObject({ framesRead: 3, medianShare: 1, worstShare: 1, framesOver: 3 });
    const dark = await checkShape(join(dir, 'own'), join(dir, 'pack'), { sky: true });
    expect(dark.data.sky).toMatchObject({ framesRead: 3, medianShare: 0, framesOver: 0 });
    // with the bodies as well, the pack's frame is read once for both and the readings are the same
    const both = await checkShape(join(dir, 'litsky'), join(dir, 'pack'), { sky: true, bodiesPx: 20 });
    expect(both.data.sky).toEqual(read.data.sky);
    expect(both.data.bodies).toBeDefined();
  });

  it('reads the pack\'s own render when asked and judges each frame against it: a render that is its own answer passes however low it reads', async () => {
    const plain = await checkShape(join(dir, 'poor'), join(dir, 'pack-poor'));
    const read = await checkShape(join(dir, 'poor'), join(dir, 'pack-poor'), { own: true });
    expect(plain.status).toBe('FAIL');
    expect(plain.data.own).toBeUndefined();
    expect(read.status).toBe('PASS');
    expect(read.data).toMatchObject({ failedFrames: 3, failedFramesRelative: 0 });
    expect(read.data.worstCorrelation).toBe(plain.data.worstCorrelation);
    const own = (read.data.perFrame as Array<{ correlation: number; own: number }>).map((f) => f.own);
    expect(own).toEqual((read.data.perFrame as Array<{ correlation: number }>).map((f) => f.correlation));
    // a pack whose own render reads well leaves the bar where it was, and a lost frame still fails
    const good = await checkShape(join(dir, 'mirrored'), join(dir, 'pack'), { own: true });
    expect(good.status).toBe('FAIL');
    expect(good.data.failedFramesRelative).toBe(good.data.failedFrames);
    expect((await checkShape(join(dir, 'good'), join(dir, 'pack'), { own: true })).status).toBe('PASS');
  });

  it('says when the pack has no beauty frames to read, and takes no verdict from the reading when the clip does not match the pack', async () => {
    await mkdir(join(dir, 'bare2'), { recursive: true });
    await writeFile(join(dir, 'bare2', 'manifest.json'), await readFile(join(dir, 'pack', 'manifest.json')));
    await writeFile(join(dir, 'bare2', 'camera.json'), await readFile(join(dir, 'pack', 'camera.json')));
    await cp(join(dir, 'pack', 'depth'), join(dir, 'bare2', 'depth'), { recursive: true });
    await cp(join(dir, 'pack', 'ids'), join(dir, 'bare2', 'ids'), { recursive: true });
    await expect(checkShape(join(dir, 'good'), join(dir, 'bare2'), { own: true })).rejects.toThrow(/no beauty\/ directory/);
    // a clip of the wrong length is a mismatch before anything is read, the pack's own frames included
    const short = await checkShape(join(dir, 'short'), join(dir, 'bare2'), { own: true });
    expect(short.status).toBe('FAIL');
    expect(short.measured).toMatch(/2 PNG frames, the pack 3/);
    // a pack whose beauty directory holds another number of frames than it has depth and ids for
    await cp(join(dir, 'pack', 'beauty'), join(dir, 'bare2', 'beauty'), { recursive: true });
    await rm(join(dir, 'bare2', 'beauty', 'f0040.png'));
    await expect(checkShape(join(dir, 'good'), join(dir, 'bare2'), { own: true })).rejects.toThrow(/own beauty frames cannot be read frame by frame: .*2 PNG frames, the pack 3/);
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
    // the pack's own render as the bar is opt-in: a clip that is a poor render handed back fails the plain bar, and passes with --own
    expect(await go(['shape', join(dir, 'poor'), '--pack', join(dir, 'pack-poor')])).toBe(1);
    expect(await go(['shape', join(dir, 'poor'), '--pack', join(dir, 'pack-poor'), '--own'])).toBe(0);
    lines.length = 0;
    expect(await go(['shape', join(dir, 'poor'), '--pack', join(dir, 'pack-poor'), '--own-margin', '0.2', '--json'])).toBe(0); // a margin implies --own
    const margin = JSON.parse(lines[lines.length - 1]!) as { gates: Array<{ data: { own: { margin: number }; failedFramesRelative: number } }> };
    expect(margin.gates[0]!.data.own.margin).toBe(0.2);
    expect(margin.gates[0]!.data.failedFramesRelative).toBe(0);
    expect(await go(['shape', join(dir, 'good'), '--pack', join(dir, 'pack'), '--own-margin', '2'])).toBe(2);
    expect(await go(['shape', join(dir, 'good'), '--pack', join(dir, 'pack'), '--own-margin', 'wide'])).toBe(2);
    lines.length = 0;
    expect(await go(['shape', join(dir, 'mirrored'), '--pack', join(dir, 'pack'), '--strength', '--bodies', '20', '--json'])).toBe(1);
    const diag = JSON.parse(lines[lines.length - 1]!) as { gates: Array<{ data: { strength: { lowestFrame: number }; bodies: { minPx: number } } }> };
    expect(diag.gates[0]!.data.strength.lowestFrame).toBe(20);
    expect(diag.gates[0]!.data.bodies.minPx).toBe(20);
    lines.length = 0;
    await go(['shape', join(dir, 'litsky'), '--pack', join(dir, 'pack'), '--sky', '--json']); // the exit code is the shape gate's, not the sky's
    const sky = JSON.parse(lines[lines.length - 1]!) as { gates: Array<{ data: { sky: { framesOver: number; lumaOver: number } } }> };
    expect([sky.gates[0]!.data.sky.framesOver, sky.gates[0]!.data.sky.lumaOver]).toEqual([3, 30]);
    expect(await go(['shape', join(dir, 'good'), '--pack', join(dir, 'pack'), '--bodies', '-1'])).toBe(2);
    expect(await go(['shape', join(dir, 'good'), '--pack', join(dir, 'pack'), '--bodies', 'big'])).toBe(2);
  });
});
