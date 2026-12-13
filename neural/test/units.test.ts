/**
 * The parts of the neural chapter that need no browser and no ffmpeg: which flight frames a clip is made of, how a depth frame
 * becomes a control frame, the graph and the request that fills it, the contact sheet and the command line's refusals. The pieces
 * that do (the pack, the film, the live-run wiring) are in pipeline.test.ts.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEPTH_CODE_NONE, decodeDepth, encodeNormalComponent } from '@masia-media-lab/city/pack';
import { encodePng, fillWorkflow, type Artifact, type Json, type Rgba } from '@masia-media-lab/gen';
import { main, USAGE, withoutLeadingDashes } from '../src/cli.ts';
import { edgeRender, mirrored, shifted } from '../src/clips.ts';
import { contactMoments, contactSheet, greyToRgba, resizeArea } from '../src/contact.ts';
import { clipDepthOf, combineEdges, CONTROL_CODECS, CONTROL_FLOOR, CONTROL_KINDS, controlFrame, controlFrameClamped, controlFrameClip, DEPTH_MAPS, depthGrey, edgeFrame, geometryEdges, isControlCodec, isControlKind, isDepthMap } from '../src/control.ts';
import { controlClips, describeReading, main as controlsMain } from '../src/controls.ts';
import { FLIGHT_FRAMES, pickFrames, planWindows, refPosition, windowOfPlace } from '../src/prepare.ts';
import { coverBox, imageInfo } from '../src/reference.ts';
import { joinWindows, readingOf } from '../src/run.ts';
import {
  initStartStep, LIGHTNING_FILES, LIGHTNING_SAMPLING, loadWorkflow, MODEL_FILES, MODEL_FILES_14B, NEGATIVE_PROMPT, PROFILES, PROMPT, restyleGraph, restyleRequest, SAMPLING, startSigma, switchStep, withBeautyInit, withLightning, withoutReference, withSamplerCfg,
  type RestyleSpec,
} from '../src/workflow.ts';

describe('which flight frames a clip is made of', () => {
  it('spreads 81 frames over the whole flight: first frame 0, last frame 179, strictly increasing', () => {
    const picked = pickFrames(81);
    expect(picked).toHaveLength(81);
    expect(picked[0]).toBe(0);
    expect(picked[80]).toBe(FLIGHT_FRAMES - 1);
    expect(picked.every((v, i) => i === 0 || v > picked[i - 1]!)).toBe(true);
    const steps = picked.slice(1).map((v, i) => v - picked[i]!);
    expect(Math.max(...steps) - Math.min(...steps)).toBeLessThanOrEqual(1); // evenly: every step is 2 or 3
  });

  it('is stable for the five-frame clip the tests use, and for one frame', () => {
    expect(pickFrames(5)).toEqual([0, 45, 90, 134, 179]);
    expect(pickFrames(1)).toEqual([0]);
  });

  it('takes every stride-th frame from the start when asked', () => {
    expect(pickFrames(5, FLIGHT_FRAMES, 2)).toEqual([0, 2, 4, 6, 8]);
    expect(pickFrames(81, FLIGHT_FRAMES, 2).at(-1)).toBe(160);
  });

  it('spreads 121 frames, what the 5B was trained at, over the flight: every flight frame different, 1 or 2 apart', () => {
    const picked = pickFrames(121);
    expect(picked).toHaveLength(121);
    expect(picked[0]).toBe(0);
    expect(picked[120]).toBe(FLIGHT_FRAMES - 1);
    expect(picked.every((v, i) => i === 0 || v > picked[i - 1]!)).toBe(true);
    expect(new Set(picked.slice(1).map((v, i) => v - picked[i]!))).toEqual(new Set([1, 2]));
    expect((121 - 1) % 4).toBe(0); // 4k + 1
  });

  it('refuses what the flight cannot give', () => {
    expect(() => pickFrames(0)).toThrow(/at least one frame/);
    expect(() => pickFrames(2.5)).toThrow(/at least one frame/);
    expect(() => pickFrames(181)).toThrow(/cannot be made of distinct/);
    expect(() => pickFrames(81, FLIGHT_FRAMES, 3)).toThrow(/run past/);
    expect(() => pickFrames(5, FLIGHT_FRAMES, 0)).toThrow(/stride/);
  });
});

describe('where in the flight a clip starts, and how it is cut into windows', () => {
  it('starts at --from with a stride of 1, or at --from with the stride given, and says when the clip would run past the flight', () => {
    expect(pickFrames(5, FLIGHT_FRAMES, undefined, 100)).toEqual([100, 101, 102, 103, 104]);
    expect(pickFrames(3, FLIGHT_FRAMES, 10, 100)).toEqual([100, 110, 120]);
    expect(pickFrames(3, FLIGHT_FRAMES, 4)).toEqual([0, 4, 8]);
    expect(pickFrames(81, FLIGHT_FRAMES, 1, 99).at(-1)).toBe(179);
    expect(() => pickFrames(81, FLIGHT_FRAMES, 1, 100)).toThrow(/run past the 180-frame flight \(the last would be frame 180\)/);
    expect(() => pickFrames(3, FLIGHT_FRAMES, 1, 180)).toThrow(/--from is a flight frame, 0 to 179/);
    expect(() => pickFrames(3, FLIGHT_FRAMES, 1, 1.5)).toThrow(/--from/);
    expect(() => pickFrames(3, FLIGHT_FRAMES, 0, 5)).toThrow(/stride/);
  });

  it('cuts a clip into windows that share their boundary frame, and refuses a cut that does not come out whole', () => {
    expect(planWindows(81, 1)).toEqual([{ first: 0, last: 80 }]);
    expect(planWindows(161, 2)).toEqual([{ first: 0, last: 80 }, { first: 80, last: 160 }]);
    expect(planWindows(5, 2)).toEqual([{ first: 0, last: 2 }, { first: 2, last: 4 }]);
    const w = planWindows(145, 3);
    expect(w.map((x) => x.last - x.first + 1)).toEqual([49, 49, 49]);
    expect(w[1]!.first).toBe(w[0]!.last);
    expect(() => planWindows(100, 2)).toThrow(/multiple of 2/);
    expect(() => planWindows(5, 0)).toThrow(/--windows/);
    expect(() => planWindows(2, 2)).toThrow(/too short/);
  });

  it('joins the windows without the first frame of every one after the first, which is the one before it ended on', () => {
    const joined = joinWindows([['a0', 'a1', 'a2'], ['b0', 'b1', 'b2'], ['c0', 'c1', 'c2']]);
    expect(joined).toEqual(['a0', 'a1', 'a2', 'b1', 'b2', 'c1', 'c2']);
    expect(joined).toHaveLength(1 + 3 * 2); // 1 + windows * (a window's frames - 1)
    expect(joinWindows([['x']])).toEqual(['x']);
    expect(joinWindows([])).toEqual([]);
  });

  it('puts a place in the clip in the window whose frame it is: a boundary frame is the earlier window\'s', () => {
    const windows = planWindows(9, 2); // 0..4 and 4..8
    expect([0, 1, 4, 5, 8].map((k) => windowOfPlace(windows, k))).toEqual([0, 0, 0, 1, 1]);
  });
});

describe('the edges a control video can show: outlines, creases of flat facets, and dots for what is too small to outline', () => {
  const [w, h] = [100, 64];
  const NEAR = 1;
  const FAR = 1000;
  const code = (z: number): number => 1 + Math.round((Math.log(z / NEAR) / Math.log(FAR / NEAR)) * 65534);
  interface Disc { cx: number; cy: number; r: number; z: number; id: number; left: [number, number, number]; right: [number, number, number] }
  const tilt = (deg: number): [number, number, number] => [Math.sin((deg * Math.PI) / 180), 0, Math.cos((deg * Math.PI) / 180)];

  /** Discs of one id each, flat in depth, with the normal of the left half and the one of the right half: a crease down the middle. */
  const frameOf = (discs: Disc[]) => {
    const depth = new Uint16Array(w * h);
    const ids = new Uint8Array(w * h);
    const normals = new Uint16Array(w * h * 3).fill(32768);
    for (const d of discs) {
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if ((x + 0.5 - d.cx) ** 2 + (y + 0.5 - d.cy) ** 2 > d.r * d.r) continue;
          const p = y * w + x;
          depth[p] = code(d.z);
          ids[p] = d.id;
          const n = x + 0.5 < d.cx ? d.left : d.right;
          for (let c = 0; c < 3; c += 1) normals[p * 3 + c] = encodeNormalComponent(n[c]!);
        }
      }
    }
    return { width: w, height: h, depth, ids, normals, near: NEAR, far: FAR, skyId: 0 };
  };
  const big45: Disc = { cx: 28, cy: 32, r: 20, z: 50, id: 7, left: [0, 0, 1], right: tilt(45) };
  const big10: Disc = { cx: 70, cy: 32, r: 20, z: 50, id: 7, left: [0, 0, 1], right: tilt(10) };
  const tiny: Disc = { cx: 94, cy: 8, r: 3, z: 200, id: 7, left: [0, 0, 1], right: tilt(60) };
  const inBox = (edges: Uint8Array, x0: number, x1: number, y0: number, y1: number): number => {
    let n = 0;
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) n += edges[y * w + x]!;
    return n;
  };

  it('outlines a body, draws the crease where a facet turns by more than the angle, and not where it turns by less', () => {
    const edges = geometryEdges(frameOf([big45, big10]), { creaseDeg: 20, lodRadiusPx: 6 });
    expect(edges[32 * w + 8]! + edges[32 * w + 7]!).toBeGreaterThan(0); // the left rim of the first disc
    expect([edges[32 * w + 27], edges[32 * w + 28]]).toEqual([1, 1]); // the 45 degree crease down its middle, two pixels wide
    expect([edges[20 * w + 27], edges[44 * w + 28]]).toEqual([1, 1]);
    expect([edges[32 * w + 69], edges[32 * w + 70]]).toEqual([0, 0]); // 10 degrees is under the angle: no line
    expect([edges[32 * w + 60], edges[32 * w + 80]]).toEqual([0, 0]); // the inside of a facet is empty
    expect(edges[2 * w + 2]).toBe(0); // so is the sky
    const strict = geometryEdges(frameOf([big45, big10]), { creaseDeg: 5, lodRadiusPx: 6 });
    expect([strict[32 * w + 69], strict[32 * w + 70]]).toEqual([1, 1]); // a lower angle draws it
  });

  it('draws a turn under the angle as a crease only where the facet it bounds is wide enough to be seen', () => {
    const small10: Disc = { cx: 90, cy: 56, r: 7, z: 50, id: 7, left: [0, 0, 1], right: tilt(10) }; // the same 10 degrees on a body a third the size
    const frame = frameOf([big10, small10]);
    const plain = geometryEdges(frame, { creaseDeg: 20, lodRadiusPx: 6 });
    expect([plain[32 * w + 69], plain[32 * w + 70], plain[56 * w + 89], plain[56 * w + 90]]).toEqual([0, 0, 0, 0]);
    expect(geometryEdges(frame, { creaseDeg: 20, lodRadiusPx: 6, facetPx: 0 })).toEqual(plain); // 0 is off
    // radius 20 x 10 degrees (0.1745 rad) is a facet 3.5 px wide; radius 7 gives 1.2 px
    const wide = geometryEdges(frame, { creaseDeg: 20, lodRadiusPx: 6, facetPx: 3 });
    expect([wide[32 * w + 69], wide[32 * w + 70]]).toEqual([1, 1]);
    expect([wide[56 * w + 89], wide[56 * w + 90]]).toEqual([0, 0]);
    const fine = geometryEdges(frame, { creaseDeg: 20, lodRadiusPx: 6, facetPx: 1 });
    expect([fine[32 * w + 69], fine[56 * w + 89], fine[56 * w + 90]]).toEqual([1, 1, 1]);
    // the rest of the picture is the same: only the creases are added
    for (let p = 0; p < w * h; p += 1) if (plain[p]) expect(wide[p]).toBe(1);
    // and the smooth shading of a curved surface is not a facet, however small the width asked for
    const smooth = geometryEdges(frameOf([{ ...big10, right: tilt(0.2) }]), { creaseDeg: 20, lodRadiusPx: 6, facetPx: 0.001 });
    expect([smooth[32 * w + 69], smooth[32 * w + 70]]).toEqual([0, 0]);
  });

  it('draws a body of a few pixels as a filled dot of 3 to 5 pixels, with no facets and no outline', () => {
    const frame = frameOf([big45, tiny]);
    const edges = geometryEdges(frame, { creaseDeg: 20, lodRadiusPx: 6 });
    const dot = inBox(edges, 86, 99, 0, 16);
    expect(dot).toBeGreaterThanOrEqual(7); // 3 pixels across
    expect(dot).toBeLessThanOrEqual(21); // 5 pixels across
    expect(edges[8 * w + 94]).toBe(1); // at its centre, filled
    expect(inBox(edges, 86, 91, 0, 16) + inBox(edges, 97, 99, 0, 16)).toBe(0); // and nothing around it
    const bare = geometryEdges(frame, { creaseDeg: 20, lodRadiusPx: 0 });
    expect(inBox(bare, 86, 99, 0, 16)).toBeGreaterThan(0); // without the dots it is the outline and the crease it has
    expect(inBox(bare, 8, 48, 12, 52)).toBe(inBox(edges, 8, 48, 12, 52)); // and the big disc is the same either way
  });

  it('refuses normals that are not the frame\'s size', () => {
    const frame = frameOf([big45]);
    expect(() => geometryEdges({ ...frame, normals: new Uint16Array(9) })).toThrow(/needs/);
  });

  it('is white lines on black alone, 0.6 of the depth with the lines at full white, or the depth with the lines black', () => {
    const edges = Uint8Array.from([0, 1, 0, 1]);
    const depth = Uint8Array.from([200, 200, 100, 100]);
    expect([...edgeFrame(edges)]).toEqual([0, 255, 0, 255]);
    expect([...combineEdges('depth-edges', depth, edges)]).toEqual([120, 255, 60, 255]);
    expect([...combineEdges('edges-over-depth', depth, edges)]).toEqual([200, 0, 100, 0]);
    expect(() => combineEdges('depth-edges', depth, new Uint8Array(3))).toThrow(/pixels/);
    expect(CONTROL_KINDS).toEqual(['depth', 'edges', 'depth-edges', 'edges-over-depth']);
    expect(isControlKind('edges')).toBe(true);
    expect(isControlKind('canny')).toBe(false);
  });
});

describe('which frame of the clip is the reference image', () => {
  const clip = pickFrames(81); // flight frames 0, 2, 4, 7, 9, ...
  it('is the first by default, the one 45 % through the clip for mid, and a place or a flight frame when named', () => {
    expect(refPosition(undefined, clip)).toBe(0);
    expect(refPosition('first', clip)).toBe(0);
    expect(refPosition('mid', clip)).toBe(36); // round(0.45 * 80)
    expect(clip[36]).toBe(81);
    expect(refPosition('k12', clip)).toBe(12);
    expect(refPosition('k80', clip)).toBe(80);
    expect(refPosition(String(clip[40]), clip)).toBe(40);
    expect(refPosition('mid', [0, 45, 90, 134, 179])).toBe(2);
    expect(refPosition('mid', [7])).toBe(0);
  });

  it('refuses a place past the clip, a flight frame the clip does not hold (naming the nearest two), and words it does not know', () => {
    expect(() => refPosition('k81', clip)).toThrow(/not in a clip of 81 frames \(k0 to k80\)/);
    expect(clip).not.toContain(82);
    expect(() => refPosition('82', clip)).toThrow(/flight frame 82 is not one of this clip's frames; the nearest are 81 \(k36\) and 83 \(k37\)/);
    expect(() => refPosition('middle', clip)).toThrow(/first, mid, k<n>/);
    expect(() => refPosition('-3', clip)).toThrow(/first, mid, k<n>/);
  });
});

describe('a depth frame becomes a control frame: near is bright, far is dim, no geometry is black', () => {
  const NEAR = 1;
  const FAR = 1000;
  const code = (z: number): number => 1 + Math.round((Math.log(z / NEAR) / Math.log(FAR / NEAR)) * 65534);

  it('reads the codes as the pack defines them (the helper above is the encoder)', () => {
    expect(decodeDepth(code(37), NEAR, FAR)).toBeCloseTo(37, 0);
    expect(DEPTH_CODE_NONE).toBe(0);
  });

  it('puts the nearest solid pixel at 255, the farthest at the floor, the sky at 0, and keeps the order between', () => {
    const depth = Uint16Array.from([code(2), code(10), code(100), code(800), 0, 0]);
    const out = controlFrame(depth, NEAR, FAR);
    expect(out[0]).toBe(255);
    expect(out[3]).toBe(CONTROL_FLOOR);
    expect(out[4]).toBe(0);
    expect(out[5]).toBe(0);
    expect(out[0]!).toBeGreaterThan(out[1]!);
    expect(out[1]!).toBeGreaterThan(out[2]!);
    expect(out[2]!).toBeGreaterThan(out[3]!);
    expect(out[3]!).toBeGreaterThan(0); // the farthest thing is still above the sky
  });

  it('maps inverse depth, not depth: a near step moves the value more than the same step far away', () => {
    const depth = Uint16Array.from([code(2), code(4), code(500), code(502), code(900)]);
    const out = controlFrame(depth, NEAR, FAR);
    expect(out[0]! - out[1]!).toBeGreaterThan(out[2]! - out[3]!);
  });

  it('is black for a frame with no geometry at all and white for a frame of one depth', () => {
    expect([...controlFrame(new Uint16Array(16), NEAR, FAR)].every((v) => v === 0)).toBe(true);
    const flat = controlFrame(new Uint16Array(16).fill(code(30)), NEAR, FAR);
    expect([...flat].every((v) => v === 255)).toBe(true);
  });

  it('does not depend on how the camera was set: the same picture of the same shapes gives the same control frame', () => {
    const depth = Uint16Array.from([code(3), code(30), code(300), 0]);
    const wider = Uint16Array.from([code(3 * 2), code(30 * 2), code(300 * 2), 0]); // everything twice as far
    const [one, two] = [controlFrame(depth, NEAR, FAR), controlFrame(wider, NEAR, FAR)];
    for (let i = 0; i < one.length; i += 1) expect(Math.abs(one[i]! - two[i]!)).toBeLessThanOrEqual(1); // the codes round, the values may differ by one step
  });
});

describe('the other ways the depth can become grey (--depth-map)', () => {
  const NEAR = 1;
  const FAR = 1000;
  const code = (z: number): number => 1 + Math.round((Math.log(z / NEAR) / Math.log(FAR / NEAR)) * 65534);
  // a frame of 200 pixels spread over 10 to 40 m, one stray speck at 900 m, one at 1.2 m, and two pixels of sky
  const spread = (): Uint16Array => {
    const px = Array.from({ length: 200 }, (_, i) => code(10 + (30 * i) / 199));
    return Uint16Array.from([...px, code(900), code(1.2), 0, 0]);
  };

  it('names the three maps and refuses others', () => {
    expect([...DEPTH_MAPS]).toEqual(['minmax', 'frame', 'clip']);
    expect(isDepthMap('frame')).toBe(true);
    expect(isDepthMap('clamp')).toBe(false);
    expect([...CONTROL_CODECS]).toEqual(['h264', 'lossless']);
    expect(isControlCodec('lossless')).toBe(true);
    expect(isControlCodec('h265')).toBe(false);
  });

  it('minmax is the default map and is the controlFrame already tested above, byte for byte', () => {
    const depth = spread();
    expect(Buffer.from(depthGrey('minmax', depth, NEAR, FAR, null))).toEqual(Buffer.from(controlFrame(depth, NEAR, FAR)));
  });

  it('frame: two stray specks no longer decide the scale, the sky stays 0, the order is kept and nothing real falls to 0', () => {
    const depth = spread();
    const minmax = controlFrame(depth, NEAR, FAR);
    const frame = controlFrameClamped(depth, NEAR, FAR);
    // the body of the frame (10 to 40 m) is squeezed into a few steps by the speck at 900 m under minmax, and uses the range under frame
    const body = (grey: Uint8Array): number => Math.max(...grey.subarray(0, 200)) - Math.min(...grey.subarray(0, 200));
    expect(body(frame)).toBeGreaterThan(body(minmax) * 3);
    expect(frame[202]).toBe(0);
    expect(frame[203]).toBe(0);
    for (let i = 1; i < 200; i += 1) expect(frame[i]!).toBeLessThanOrEqual(frame[i - 1]!); // nearer is brighter (the pixels run away from the eye)
    expect(Math.min(...[...frame.subarray(0, 202)])).toBeGreaterThanOrEqual(CONTROL_FLOOR);
    expect(frame[200]).toBe(CONTROL_FLOOR); // the farthest speck is clamped to the far end, which is the floor, not the sky
    expect(frame[201]).toBe(255);
  });

  it('frame: the 0.6 gamma lifts the middle: a pixel half way (in inverse depth) between the ends is brighter than the linear mapping gives', () => {
    const depth = Uint16Array.from(Array.from({ length: 100 }, (_, i) => code(10 + i * 0.5)));
    const frame = controlFrameClamped(depth, NEAR, FAR, CONTROL_FLOOR, 0.6);
    const linear = controlFrameClamped(depth, NEAR, FAR, CONTROL_FLOOR, 1);
    expect(frame[50]!).toBeGreaterThan(linear[50]!);
    expect(frame[0]).toBe(linear[0]); // the ends do not move
    expect(frame[99]).toBe(linear[99]);
  });

  it('frame: no geometry is black, one depth is white', () => {
    expect([...controlFrameClamped(new Uint16Array(16), NEAR, FAR)].every((v) => v === 0)).toBe(true);
    expect([...controlFrameClamped(new Uint16Array(16).fill(code(30)), NEAR, FAR)].every((v) => v === 255)).toBe(true);
  });

  it('clip: the scale is the clip\'s own 1st and 99th percentile of depth over all its frames, found with each frame read once', async () => {
    // frame 0 sees 10..20 m through a camera with range 1..1000, frame 1 sees 100..200 m through a camera with range 50..5000: codes differ, metres are what count
    const a = Uint16Array.from(Array.from({ length: 400 }, (_, i) => code(10 + (10 * i) / 399)));
    const code2 = (z: number): number => 1 + Math.round((Math.log(z / 50) / Math.log(5000 / 50)) * 65534);
    const b = Uint16Array.from(Array.from({ length: 400 }, (_, i) => code2(100 + (100 * i) / 399)));
    const reads: number[] = [];
    const clip = await clipDepthOf([{ near: 1, far: 1000 }, { near: 50, far: 5000 }], async (k) => {
      reads.push(k);
      return k === 0 ? a : b;
    });
    expect(reads).toEqual([0, 1]);
    expect(clip.near).toBeGreaterThan(9.5);
    expect(clip.near).toBeLessThan(11);
    expect(clip.far).toBeGreaterThan(190);
    expect(clip.far).toBeLessThan(210);
    // the same metres are the same grey in both frames, whatever their own codes
    const x = controlFrameClip(Uint16Array.from([code(150)]), 1, 1000, clip);
    const y = controlFrameClip(Uint16Array.from([code2(150)]), 50, 5000, clip);
    expect(Math.abs(x[0]! - y[0]!)).toBeLessThanOrEqual(1);
    // near is bright, far is the floor, between is between, sky is 0, and it is logarithmic: the geometric mean of the ends is mid grey
    const mid = Math.sqrt(clip.near * clip.far);
    const g = controlFrameClip(Uint16Array.from([code(clip.near), code(mid), code(clip.far), 0]), 1, 1000, clip);
    expect(g[0]).toBe(255);
    expect(Math.abs(g[1]! - (CONTROL_FLOOR + 255) / 2)).toBeLessThanOrEqual(2);
    expect(g[2]).toBe(CONTROL_FLOOR);
    expect(g[3]).toBe(0);
    // outside the clip's own range it clamps rather than wrapping
    const out = controlFrameClip(Uint16Array.from([code(2), code(900)]), 1, 1000, clip);
    expect([out[0], out[1]]).toEqual([255, CONTROL_FLOOR]);
  });

  it('clip: asking for it without the clip depth, or for a clip with no geometry, is an error', async () => {
    expect(() => depthGrey('clip', new Uint16Array(4), NEAR, FAR, null)).toThrow(/clip/);
    await expect(clipDepthOf([{ near: 1, far: 1000 }], async () => new Uint16Array(8))).rejects.toThrow(/no geometry/);
    await expect(clipDepthOf([], async () => new Uint16Array(8))).rejects.toThrow(/no frames/);
  });
});

describe('the contact sheet', () => {
  const swatch = (v: number, w = 64, h = 32) => greyToRgba(new Uint8Array(w * h).fill(v), w, h);

  it('lays rows of pictures on a ground, the cell size from the first picture', () => {
    const sheet = contactSheet([[swatch(10), swatch(120), swatch(250)], [swatch(30), swatch(60), swatch(90)]], 32, 2);
    expect(sheet.width).toBe(3 * 32 + 4 * 2);
    expect(sheet.height).toBe(2 * 16 + 3 * 2);
    expect(sheet.data[(2 * sheet.width + 2) * 4]).toBe(10); // the first cell's top-left pixel
    expect(sheet.data[(2 * sheet.width + 2 + 32 + 2 + 32 + 2) * 4]).toBe(250); // the third
    expect(sheet.data[3]).toBe(255); // opaque everywhere
  });

  it('resizes by area: a half-and-half stripe averages to the middle', () => {
    const data = new Uint8Array(4 * 4 * 4);
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) data.set(x < 2 ? [0, 0, 0, 255] : [200, 200, 200, 255], (y * 4 + x) * 4);
    const small = resizeArea({ width: 4, height: 4, data }, 1, 1);
    expect(small.data[0]).toBe(100);
  });

  it('refuses an empty sheet', () => {
    expect(() => contactSheet([], 32)).toThrow(/at least one picture/);
  });
});

describe('the graph and the request that fills it', () => {
  const spec: RestyleSpec = {
    seed: 7, width: 1280, height: 704, frames: 81, fps: 16, steps: SAMPLING.steps, cfg: SAMPLING.cfg, shift: SAMPLING.shift,
    sampler: SAMPLING.sampler, scheduler: SAMPLING.scheduler, prompt: PROMPT, negative: NEGATIVE_PROMPT, models: { ...MODEL_FILES },
  };
  const artifact = (name: string): Artifact => ({ name, sha256: 'ab'.repeat(32), bytes: 1 }) as unknown as Artifact;

  it('has every placeholder supplied by the request, and the request supplies nothing the graph ignores', async () => {
    const workflow = await loadWorkflow();
    const request = restyleRequest(spec, workflow, artifact('ref.png'), artifact('control.mp4'));
    const named = new Set([...JSON.stringify(workflow).matchAll(/"\{\{(\w+)\}\}"/g)].map((m) => m[1]!));
    const supplied = new Set([...Object.keys(request.params ?? {}).filter((k) => k !== 'workflow'), ...Object.keys(request.inputs ?? {}), 'prompt', 'seed']);
    expect([...named].filter((k) => !supplied.has(k))).toEqual([]);
    expect([...supplied].filter((k) => !named.has(k))).toEqual([]);
  });

  it('names a window\'s job and its output files after the window, and leaves the one-window request as it was', async () => {
    const workflow = await loadWorkflow();
    const whole = restyleRequest(spec, workflow, artifact('ref.png'), artifact('control.mp4'));
    expect([whole.id, whole.params?.['filename_prefix']]).toEqual(['restyle-seed7', 'neural/seed7']);
    const second = restyleRequest({ ...spec, frames: 49 }, workflow, artifact('ref.png'), artifact('control.mp4'), 1);
    expect([second.id, second.params?.['filename_prefix'], second.params?.['length']]).toEqual(['restyle-seed7-w1', 'neural/seed7-w1', 49]);
    expect(second.outputSeconds).toBeCloseTo(49 / 16);
  });

  it('fills to a graph with no placeholder left, numbers as numbers and the two uploads by the names the worker gave them', async () => {
    const workflow = await loadWorkflow();
    const request = restyleRequest(spec, workflow, artifact('ref.png'), artifact('control.mp4'));
    const values: Record<string, Json> = { prompt: request.prompt ?? '', seed: request.seed ?? 0, ref_image: 'aaaa.png', control_video: 'bbbb.mp4' };
    for (const [k, v] of Object.entries(request.params ?? {})) if (k !== 'workflow') values[k] = v as Json;
    const filled = fillWorkflow(workflow, values) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    expect(JSON.stringify(filled)).not.toContain('{{');
    const byClass = (c: string) => Object.values(filled).find((n) => n.class_type === c)!.inputs;
    expect(byClass('KSampler')).toMatchObject({ seed: 7, steps: 20, cfg: 3.5, sampler_name: 'euler', scheduler: 'simple', denoise: 1 });
    expect(byClass('ModelSamplingSD3')['shift']).toBe(8);
    expect(byClass('Wan22FunControlToVideo')).toMatchObject({ width: 1280, height: 704, length: 81, batch_size: 1 });
    expect(byClass('LoadImage')['image']).toBe('aaaa.png');
    expect(byClass('LoadVideo')['file']).toBe('bbbb.mp4');
    expect(byClass('UNETLoader')['unet_name']).toBe('wan2.2_fun_control_5B_bf16.safetensors');
    expect(byClass('CLIPLoader')).toMatchObject({ clip_name: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', type: 'wan' });
    expect(byClass('VAELoader')['vae_name']).toBe('wan2.2_vae.safetensors');
  });

  it('keeps the subject in the prompt: spheres, not buildings', () => {
    expect(PROMPT).toMatch(/sphere/i);
    expect(PROMPT).not.toMatch(/building|skyscraper|street/i);
    expect(NEGATIVE_PROMPT).toMatch(/building/);
    expect(NEGATIVE_PROMPT).toMatch(/out of focus.*blobs.*melted shapes/); // what a soft restyle of spheres turns into
  });

  it('is one request per seed and carries the two inputs', async () => {
    const workflow = await loadWorkflow();
    const request = restyleRequest(spec, workflow, artifact('ref.png'), artifact('control.mp4'));
    expect(request.id).toBe('restyle-seed7');
    expect(request.provider).toBe('local-gpu');
    expect(request.kind).toBe('video');
    expect(Object.keys(request.inputs ?? {}).sort()).toEqual(['control_video', 'ref_image']);
    expect(request.params).not.toHaveProperty('denoise'); // the plain graph denoises all the way and says so in the template
  });

  describe('with no reference image (--ref-frame none)', () => {
    type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    const control = artifact('control.mp4');
    const bare: RestyleSpec = { ...spec, noReference: true };
    const names = (graph: Json): Set<string> => new Set([...JSON.stringify(graph).matchAll(/"\{\{(\w+)\}\}"/g)].map((m) => m[1]!));
    const linksResolve = (graph: Graph): string[] =>
      Object.entries(graph).flatMap(([id, n]) => Object.values(n.inputs).flatMap((v) => (Array.isArray(v) && typeof v[0] === 'string' && !(v[0] in graph) ? [`${id} -> ${v[0]}`] : [])));

    it('leaves ref_image of the conditioning node unconnected and drops the loader of it, in both graphs, and changes nothing else', async () => {
      for (const model of ['5b', '14b'] as const) {
        const workflow = await loadWorkflow(model);
        const before = JSON.stringify(workflow);
        const graph = withoutReference(workflow) as unknown as Graph;
        const plain = workflow as unknown as Graph;
        expect(JSON.stringify(workflow)).toBe(before); // the graph it was given is not changed
        expect(Object.values(graph).some((n) => n.class_type === 'LoadImage')).toBe(false);
        expect(Object.keys(graph)).toEqual(Object.keys(plain).filter((id) => plain[id]!.class_type !== 'LoadImage'));
        const { ref_image: gone, ...kept } = plain['8']!.inputs;
        expect(gone).toEqual(['5', 0]);
        expect(graph['8']!.inputs).toEqual(kept);
        expect(graph['8']!.inputs).toMatchObject({ control_video: ['7', 0], positive: ['2', 0], negative: ['3', 0], vae: ['4', 0] });
        for (const id of Object.keys(graph)) if (id !== '8') expect(graph[id], `${model} node ${id}`).toEqual(plain[id]);
        expect(linksResolve(graph)).toEqual([]);
        expect(names(graph as unknown as Json).has('ref_image')).toBe(false);
      }
    });

    it('is the template itself, not a copy of it, when there is a reference: the default graph is what it was', async () => {
      for (const model of ['5b', '14b'] as const) {
        const workflow = await loadWorkflow(model);
        expect(restyleGraph({ lightning: false, steps: 20 }, workflow)).toBe(workflow);
        expect(restyleGraph({ lightning: false, steps: 20, noReference: false }, workflow)).toBe(workflow);
        expect(restyleGraph({ lightning: false, steps: 20, noReference: true }, workflow)).not.toBe(workflow);
      }
    });

    it('carries the control video alone (and the beauty video with --init), and supplies every placeholder the graph names and nothing it ignores', async () => {
      const workflow = await loadWorkflow();
      const plain = restyleRequest(bare, workflow, null, control);
      expect(Object.keys(plain.inputs ?? {})).toEqual(['control_video']);
      const withInit = restyleRequest(bare, workflow, null, control, undefined, { video: artifact('init.mp4'), denoise: 0.25 });
      expect(Object.keys(withInit.inputs ?? {}).sort()).toEqual(['control_video', 'init_video']);
      for (const request of [plain, withInit]) {
        const supplied = new Set([...Object.keys(request.params ?? {}).filter((k) => k !== 'workflow'), ...Object.keys(request.inputs ?? {}), 'prompt', 'seed']);
        const named = names(request.params!['workflow'] as Json);
        expect([...named].filter((k) => !supplied.has(k))).toEqual([]);
        expect([...supplied].filter((k) => !named.has(k))).toEqual([]);
      }
      // filled the way the provider fills it, with no name for a reference: nothing is left unfilled and nothing asks for one
      const values: Record<string, Json> = { prompt: plain.prompt ?? '', seed: plain.seed ?? 0, control_video: 'bbbb.mp4' };
      for (const [k, v] of Object.entries(plain.params ?? {})) if (k !== 'workflow') values[k] = v as Json;
      const filled = fillWorkflow(plain.params!['workflow'] as Json, values) as Graph;
      expect(JSON.stringify(filled)).not.toContain('{{');
      expect(Object.values(filled).some((n) => n.class_type === 'LoadImage')).toBe(false);
    });

    it('works with the 14B pair, its LoRAs and a start from the beauty frames, whichever model the start leaves out', async () => {
      const workflow = await loadWorkflow('14b');
      const spec14: RestyleSpec = { ...bare, model: '14b', width: 832, height: 480, models: { ...MODEL_FILES_14B, loraHigh: LIGHTNING_FILES.high, loraLow: LIGHTNING_FILES.low } };
      for (const lightning of [false, true]) {
        for (const denoise of [undefined, 0.75, 0.25]) {
          const request = restyleRequest({ ...spec14, lightning }, workflow, null, control, undefined, denoise === undefined ? undefined : { video: artifact('init.mp4'), denoise });
          const graph = request.params!['workflow'] as unknown as Graph;
          const label = `lightning ${lightning}, denoise ${String(denoise)}`;
          expect(Object.values(graph).some((n) => n.class_type === 'LoadImage'), label).toBe(false);
          expect(Object.values(graph).filter((n) => n.class_type === 'Wan22FunControlToVideo')[0]!.inputs, label).not.toHaveProperty('ref_image');
          expect(linksResolve(graph), label).toEqual([]);
          expect(Object.keys(request.inputs ?? {}), label).not.toContain('ref_image');
        }
      }
    });

    it('refuses a request whose picture and graph disagree, and a graph it cannot take a reference away from', async () => {
      const workflow = await loadWorkflow();
      expect(() => restyleRequest(spec, workflow, null, control)).toThrow(/no reference picture was given for a graph that has a reference/);
      expect(() => restyleRequest(bare, workflow, artifact('ref.png'), control)).toThrow(/a reference picture was given for a graph that has none/);
      expect(() => withoutReference({ '1': { class_type: 'CLIPLoader', inputs: {} } } as unknown as Json)).toThrow(/no single Wan22FunControlToVideo/);
      expect(() => withoutReference({ '1': { class_type: 'LoadVideo', inputs: {} }, '2': { class_type: 'Wan22FunControlToVideo', inputs: { ref_image: ['1', 0] } } } as unknown as Json)).toThrow(/other than a LoadImage/);
      expect(() => withoutReference({ '2': { class_type: 'Wan22FunControlToVideo', inputs: {} } } as unknown as Json)).toThrow(/other than a LoadImage/);
    });
  });

  describe('started from the beauty frames (--init beauty)', () => {
    type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

    it('adds a loader, a splitter and an encoder, feeds the sampler the encoded frames, and leaves the plain graph as it was', async () => {
      const workflow = await loadWorkflow();
      const before = JSON.stringify(workflow);
      const graph = withBeautyInit(workflow) as unknown as Graph;
      expect(JSON.stringify(workflow)).toBe(before);
      expect(Object.keys(graph).length).toBe(Object.keys(workflow as object).length + 3);
      expect(graph['14']).toEqual({ class_type: 'LoadVideo', inputs: { file: '{{init_video}}' } });
      expect(graph['15']).toEqual({ class_type: 'GetVideoComponents', inputs: { video: ['14', 0] } });
      expect(graph['16']).toEqual({ class_type: 'VAEEncode', inputs: { pixels: ['15', 0], vae: ['4', 0] } });
      expect(graph['11']!.inputs).toMatchObject({ latent_image: ['16', 0], denoise: '{{denoise}}', positive: ['8', 0], negative: ['8', 1] });
      // the control and the reference are wired as before
      expect(graph['8']!.inputs).toMatchObject({ ref_image: ['5', 0], control_video: ['7', 0] });
      expect(graph['6']).toEqual((workflow as unknown as Graph)['6']);
      expect(() => withBeautyInit({ '1': { class_type: 'CLIPLoader', inputs: {} } } as unknown as Json)).toThrow(/not the KSampler/);
      expect(() => withBeautyInit(graph as unknown as Json)).toThrow(/already has a node/);
    });

    it('asks for a third upload and the denoise, and fills to a graph with no placeholder left', async () => {
      const workflow = await loadWorkflow();
      const request = restyleRequest(spec, workflow, artifact('ref.png'), artifact('control.mp4'), undefined, { video: artifact('init.mp4'), denoise: 0.25 });
      expect(Object.keys(request.inputs ?? {}).sort()).toEqual(['control_video', 'init_video', 'ref_image']);
      expect(request.params).toMatchObject({ denoise: 0.25, shift: 8, length: 81 });
      expect(request.id).toBe('restyle-seed7');
      const values: Record<string, Json> = { prompt: request.prompt ?? '', seed: request.seed ?? 0, ref_image: 'aaaa.png', control_video: 'bbbb.mp4', init_video: 'cccc.mp4' };
      for (const [k, v] of Object.entries(request.params ?? {})) if (k !== 'workflow') values[k] = v as Json;
      const filled = fillWorkflow(request.params!['workflow'] as Json, values) as Graph;
      expect(JSON.stringify(filled)).not.toContain('{{');
      expect(filled['6']!.inputs['file']).toBe('bbbb.mp4');
      expect(filled['14']!.inputs['file']).toBe('cccc.mp4');
      expect(filled['11']!.inputs['denoise']).toBe(0.25);
    });

    it('says where on the noise scale a denoise starts, at the shift that moves it', () => {
      expect(startSigma(8, 0.25)).toBeCloseTo(0.727, 3);
      expect(startSigma(3, 0.45)).toBeCloseTo(0.711, 3);
      expect(startSigma(8, 1)).toBe(1);
      expect(startSigma(1, 0.3)).toBeCloseTo(0.3, 10); // no shift: the share is the sigma
      expect(startSigma(8, 0.1)).toBeLessThan(startSigma(8, 0.2));
    });
  });

  describe('the 14B pair (--model 14b)', () => {
    type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    const spec14: RestyleSpec = { ...spec, model: '14b', width: 832, height: 480, models: { ...MODEL_FILES_14B } };
    const lightSpec: RestyleSpec = {
      ...spec14, lightning: true, steps: LIGHTNING_SAMPLING.steps, cfg: LIGHTNING_SAMPLING.cfg, models: { ...MODEL_FILES_14B, loraHigh: LIGHTNING_FILES.high, loraLow: LIGHTNING_FILES.low },
    };
    const ref = artifact('ref.png');
    const control = artifact('control.mp4');
    /** The graph a request carries, filled the way the provider fills it (the three uploads by made-up names). */
    const filled = (request: ReturnType<typeof restyleRequest>): Graph => {
      const values: Record<string, Json> = { prompt: request.prompt ?? '', seed: request.seed ?? 0, ref_image: 'aaaa.png', control_video: 'bbbb.mp4', init_video: 'cccc.mp4' };
      for (const [k, v] of Object.entries(request.params ?? {})) if (k !== 'workflow') values[k] = v as Json;
      return fillWorkflow(request.params!['workflow'] as Json, values) as Graph;
    };
    const names = (graph: Json): Set<string> => new Set([...JSON.stringify(graph).matchAll(/"\{\{(\w+)\}\}"/g)].map((m) => m[1]!));

    it('is the official template\'s graph: a loader, a shift and a sampler for each of the two models, the first leaving noise in for the second', async () => {
      const workflow = await loadWorkflow('14b');
      const g = filled(restyleRequest(spec14, workflow, ref, control));
      expect(JSON.stringify(g)).not.toContain('{{');
      const count = (c: string): number => Object.values(g).filter((n) => n.class_type === c).length;
      expect([count('UNETLoader'), count('ModelSamplingSD3'), count('KSamplerAdvanced'), count('KSampler'), count('LoraLoaderModelOnly')]).toEqual([2, 2, 2, 0, 0]);
      expect(g['9']!.inputs).toMatchObject({ unet_name: 'wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors', weight_dtype: 'default' });
      expect(g['17']!.inputs).toMatchObject({ unet_name: 'wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors', weight_dtype: 'default' });
      expect(g['10']!.inputs).toEqual({ model: ['9', 0], shift: 8 });
      expect(g['18']!.inputs).toEqual({ model: ['17', 0], shift: 8 });
      expect(g['4']!.inputs['vae_name']).toBe('wan_2.1_vae.safetensors'); // the 14B uses the 2.1 VAE
      expect(g['1']!.inputs).toMatchObject({ clip_name: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', type: 'wan' });
      expect(g['8']!.class_type).toBe('Wan22FunControlToVideo');
      expect(g['8']!.inputs).toMatchObject({ width: 832, height: 480, length: 81, batch_size: 1, ref_image: ['5', 0], control_video: ['7', 0] });
      const shared = { positive: ['8', 0], negative: ['8', 1], noise_seed: 7, steps: 20, cfg: 3.5, sampler_name: 'euler', scheduler: 'simple' };
      expect(g['11']!.inputs).toEqual({ ...shared, model: ['10', 0], add_noise: 'enable', latent_image: ['8', 2], start_at_step: 0, end_at_step: 10, return_with_leftover_noise: 'enable' });
      expect(g['19']!.inputs).toEqual({ ...shared, model: ['18', 0], add_noise: 'disable', latent_image: ['11', 0], start_at_step: 10, end_at_step: 10000, return_with_leftover_noise: 'disable' });
      expect(g['12']!.inputs).toEqual({ samples: ['19', 0], vae: ['4', 0] });
    });

    it('supplies every placeholder of the graph it sends, and nothing the graph ignores, plain, with the LoRAs and from the beauty frames', async () => {
      const workflow = await loadWorkflow('14b');
      const init = (denoise: number) => ({ video: artifact('init.mp4'), denoise });
      for (const [s, from] of [[spec14, undefined], [lightSpec, undefined], [spec14, init(0.75)]] as const) {
        const request = restyleRequest(s, workflow, ref, control, undefined, from);
        const supplied = new Set([...Object.keys(request.params ?? {}).filter((k) => k !== 'workflow'), ...Object.keys(request.inputs ?? {}), 'prompt', 'seed']);
        const named = names(request.params!['workflow'] as Json);
        expect([...named].filter((k) => !supplied.has(k))).toEqual([]);
        expect([...supplied].filter((k) => !named.has(k))).toEqual([]);
      }
      // from frames noised past the hand-over the high-noise model is out of the graph: what it was told about (and the hand-over step, which only it needed) is supplied and unused, nothing else is
      for (const [s, ignored] of [[spec14, ['unet_name', 'split_step']], [lightSpec, ['unet_name', 'lora_high_name', 'split_step']]] as const) {
        const request = restyleRequest(s, workflow, ref, control, undefined, init(0.25));
        const supplied = new Set([...Object.keys(request.params ?? {}).filter((k) => k !== 'workflow'), ...Object.keys(request.inputs ?? {}), 'prompt', 'seed']);
        const named = names(request.params!['workflow'] as Json);
        expect([...named].filter((k) => !supplied.has(k))).toEqual([]);
        expect([...supplied].filter((k) => !named.has(k)).sort()).toEqual([...ignored].sort());
      }
    });

    it('names the model in the request, with the LoRAs when they are on, and asks for the low-noise model by name', async () => {
      const workflow = await loadWorkflow('14b');
      const plain = restyleRequest(spec14, workflow, ref, control);
      expect(plain.model).toBe('wan2.2-fun-control-14b');
      expect(plain.params).toMatchObject({ unet_name: MODEL_FILES_14B.unet, unet_low_name: MODEL_FILES_14B.unetLow, vae_name: 'wan_2.1_vae.safetensors', split_step: 10, steps: 20 });
      expect(plain.params).not.toHaveProperty('lora_high_name');
      const light = restyleRequest(lightSpec, workflow, ref, control);
      expect(light.model).toBe('wan2.2-fun-control-14b+lightx2v-4steps');
      expect(light.params).toMatchObject({ lora_high_name: LIGHTNING_FILES.high, lora_low_name: LIGHTNING_FILES.low, steps: 4, cfg: 1, split_step: 2 });
      expect(restyleRequest(spec, await loadWorkflow(), ref, control).model).toBe('wan2.2-fun-control-5b'); // the 5B request is what it was
      expect(() => restyleRequest({ ...spec14, models: { ...MODEL_FILES_14B, unetLow: undefined } as never }, workflow, ref, control)).toThrow(/models\.unetLow/);
      expect(() => restyleRequest({ ...lightSpec, models: { ...MODEL_FILES_14B } }, workflow, ref, control)).toThrow(/needs a LoRA for each model/);
    });

    it('puts a LoRA on each model between its loader and its shift, each its own, and leaves the graph it was given as it was', async () => {
      const workflow = await loadWorkflow('14b');
      const before = JSON.stringify(workflow);
      const fiveB = await loadWorkflow();
      const g = withLightning(workflow) as unknown as Graph;
      expect(JSON.stringify(workflow)).toBe(before);
      expect(g['20']).toEqual({ class_type: 'LoraLoaderModelOnly', inputs: { model: ['9', 0], lora_name: '{{lora_high_name}}', strength_model: 1 } });
      expect(g['21']).toEqual({ class_type: 'LoraLoaderModelOnly', inputs: { model: ['17', 0], lora_name: '{{lora_low_name}}', strength_model: 1 } });
      expect(g['10']!.inputs['model']).toEqual(['20', 0]);
      expect(g['18']!.inputs['model']).toEqual(['21', 0]);
      expect(Object.keys(g).length).toBe(Object.keys(workflow as object).length + 2);
      const filledLight = filled(restyleRequest(lightSpec, workflow, ref, control));
      expect(filledLight['20']!.inputs['lora_name']).toBe('wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors');
      expect(filledLight['21']!.inputs['lora_name']).toBe('wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors');
      // 4 steps: two and two, cfg 1
      expect(filledLight['11']!.inputs).toMatchObject({ steps: 4, cfg: 1, start_at_step: 0, end_at_step: 2 });
      expect(filledLight['19']!.inputs).toMatchObject({ steps: 4, cfg: 1, start_at_step: 2, end_at_step: 10000 });
      expect(() => withLightning(fiveB)).toThrow(/for the 14B graph/);
      expect(() => withLightning(g as unknown as Json)).toThrow(/already has a node/);
    });

    it('starts the high-noise model at the step the denoise names while that is in its half, and the low-noise model alone past it', async () => {
      const workflow = await loadWorkflow('14b');
      // 20 steps, a denoise of 0.75: step 5, in the high-noise model's half; it starts there with the encoded frames and the noise of that step
      const both = filled(restyleRequest(spec14, workflow, ref, control, undefined, { video: artifact('init.mp4'), denoise: 0.75 }));
      expect(both['16']).toEqual({ class_type: 'VAEEncode', inputs: { pixels: ['15', 0], vae: ['4', 0] } });
      expect(both['11']!.inputs).toMatchObject({ add_noise: 'enable', latent_image: ['16', 0], start_at_step: 5, end_at_step: 10, return_with_leftover_noise: 'enable' });
      expect(both['19']!.inputs).toMatchObject({ add_noise: 'disable', latent_image: ['11', 0], start_at_step: 10 });
      expect(Object.values(both).filter((n) => n.class_type === 'KSamplerAdvanced')).toHaveLength(2);
      // a denoise of 0.25: step 15, past the hand-over: the high-noise model is not in the graph at all, the low-noise one adds the noise
      const low = filled(restyleRequest(spec14, workflow, ref, control, undefined, { video: artifact('init.mp4'), denoise: 0.25 }));
      expect(low['19']!.inputs).toMatchObject({ add_noise: 'enable', latent_image: ['16', 0], start_at_step: 15, end_at_step: 10000, return_with_leftover_noise: 'disable', noise_seed: 7 });
      for (const gone of ['9', '10', '11']) expect(low).not.toHaveProperty(gone);
      expect(Object.values(low).filter((n) => n.class_type === 'UNETLoader').map((n) => n.inputs['unet_name'])).toEqual([MODEL_FILES_14B.unetLow]);
      expect(low['12']!.inputs).toEqual({ samples: ['19', 0], vae: ['4', 0] });
      expect(low['8']!.inputs).toMatchObject({ ref_image: ['5', 0], control_video: ['7', 0] }); // the control and the reference stay wired
      // with the LoRAs, the high-noise one goes with its model
      const lowLight = filled(restyleRequest(lightSpec, workflow, ref, control, undefined, { video: artifact('init.mp4'), denoise: 0.25 }));
      expect(lowLight['19']!.inputs).toMatchObject({ steps: 4, start_at_step: 3, add_noise: 'enable' }); // round(4 x 0.25) = 1 step: step 3 of 4
      expect(Object.values(lowLight).filter((n) => n.class_type === 'LoraLoaderModelOnly').map((n) => n.inputs['lora_name'])).toEqual([LIGHTNING_FILES.low]);
      expect(() => withBeautyInit(workflow)).toThrow(/needs the steps and the denoise/);
      // the graph is the same graph through restyleGraph
      expect(restyleGraph(spec14, workflow, { denoise: 0.25 })).toEqual(withBeautyInit(workflow, { steps: 20, denoise: 0.25 }));
    });

    it('applies each LoRA at its own strength (1 unless said), and a strength not given leaves the graph byte for byte as it was', async () => {
      const workflow = await loadWorkflow('14b');
      const before = JSON.stringify(workflow);
      expect(JSON.stringify(withLightning(workflow, {}))).toBe(JSON.stringify(withLightning(workflow)));
      expect(JSON.stringify(withLightning(workflow, { high: 1, low: 1 }))).toBe(JSON.stringify(withLightning(workflow)));
      const weak = withLightning(workflow, { high: 0.5 }) as unknown as Graph;
      expect(JSON.stringify(workflow)).toBe(before);
      expect(weak['20']!.inputs['strength_model']).toBe(0.5);
      expect(weak['21']!.inputs['strength_model']).toBe(1);
      const both = withLightning(workflow, { high: 0.25, low: 0.75 }) as unknown as Graph;
      expect([both['20']!.inputs['strength_model'], both['21']!.inputs['strength_model']]).toEqual([0.25, 0.75]);
      // through the request: the graph carries the number, nothing is added to the parameters, the LoRAs are still the request's two
      const request = restyleRequest({ ...lightSpec, loraStrengthHigh: 0.5 }, workflow, ref, control);
      expect(filled(request)['20']!.inputs).toMatchObject({ lora_name: LIGHTNING_FILES.high, strength_model: 0.5 });
      expect(Object.keys(request.params!).sort()).toEqual(Object.keys(restyleRequest(lightSpec, workflow, ref, control).params!).sort());
    });

    it('gives each sampler its own guidance, the other keeps the request\'s, and neither given is the graph itself', async () => {
      const workflow = await loadWorkflow('14b');
      const before = JSON.stringify(workflow);
      expect(withSamplerCfg(workflow, {})).toBe(workflow);
      expect(restyleGraph(spec14, workflow)).toBe(workflow);
      const high = withSamplerCfg(workflow, { high: 3.5 }) as unknown as Graph;
      expect(JSON.stringify(workflow)).toBe(before);
      expect([high['11']!.inputs['cfg'], high['19']!.inputs['cfg']]).toEqual([3.5, '{{cfg}}']);
      // the lightning pair at cfg 1 with the high-noise sampler at 3.5 and its LoRA at half strength: the second sampler keeps the request's 1
      const request = restyleRequest({ ...lightSpec, cfgHigh: 3.5, loraStrengthHigh: 0.5 }, workflow, ref, control);
      const graph = filled(request);
      expect([graph['11']!.inputs['cfg'], graph['19']!.inputs['cfg']]).toEqual([3.5, 1]);
      expect([graph['20']!.inputs['strength_model'], graph['21']!.inputs['strength_model']]).toEqual([0.5, 1]);
      expect(request.params).toMatchObject({ cfg: 1, steps: 4 });
      const lowOnly = filled(restyleRequest({ ...spec14, cfgLow: 1 }, workflow, ref, control));
      expect([lowOnly['11']!.inputs['cfg'], lowOnly['19']!.inputs['cfg']]).toEqual([3.5, 1]);
      // the 5B graph has one sampler, and it is not a KSamplerAdvanced
      const fiveB = await loadWorkflow();
      expect(() => withSamplerCfg(fiveB, { high: 2 })).toThrow(/for the 14B graph/);
      // started from the beauty frames the guidance stays where it was put
      const started = filled(restyleRequest({ ...spec14, cfgHigh: 2, cfgLow: 1.5 }, workflow, ref, control, undefined, { video: artifact('init.mp4'), denoise: 0.75 }));
      expect([started['11']!.inputs['cfg'], started['19']!.inputs['cfg']]).toEqual([2, 1.5]);
    });

    it('refuses guidance or strength for a model the start leaves out, since it would change nothing', async () => {
      const workflow = await loadWorkflow('14b');
      const init = { video: artifact('init.mp4'), denoise: 0.25 }; // step 15: only the low-noise model works
      expect(() => restyleRequest({ ...spec14, cfgHigh: 2 }, workflow, ref, control, undefined, init)).toThrow(/high-noise model, which this --init and --denoise do not use/);
      expect(() => restyleRequest({ ...lightSpec, loraStrengthHigh: 0.5 }, workflow, ref, control, undefined, init)).toThrow(/do not use/);
      const lowOnly = filled(restyleRequest({ ...lightSpec, cfgLow: 2, loraStrengthLow: 0.5 }, workflow, ref, control, undefined, init));
      expect(lowOnly['19']!.inputs['cfg']).toBe(2);
      expect(lowOnly['21']!.inputs['strength_model']).toBe(0.5);
    });

    it('hands over after half the steps and starts a denoise at the last steps of the schedule', () => {
      expect([switchStep(20), switchStep(4), switchStep(5), switchStep(2)]).toEqual([10, 2, 3, 1]);
      expect([initStartStep(20, 0.25), initStartStep(20, 0.75), initStartStep(4, 0.25), initStartStep(4, 0.5)]).toEqual([15, 5, 3, 2]);
      expect(initStartStep(20, 0.001)).toBe(19); // at least one step is run
      expect(initStartStep(20, 0.999)).toBe(0);
      // shift 8: the hand-over at half the steps is at sigma 0.889
      expect(startSigma(8, 1 - switchStep(20) / 20)).toBeCloseTo(0.889, 3);
    });

    it('is a profile of its own: the 14B pair, the 2.1 VAE, 832x480, and the numbers of the official template', () => {
      expect(PROFILES['14b']).toMatchObject({ name: '14b', template: 'wan22-fun-control-14b.json', size: { width: 832, height: 480 }, sampling: { steps: 20, cfg: 3.5, shift: 8, sampler: 'euler', scheduler: 'simple' } });
      expect(PROFILES['14b'].files.vae).toBe('wan_2.1_vae.safetensors');
      expect(PROFILES['5b'].files).toEqual(MODEL_FILES);
      expect(LIGHTNING_SAMPLING).toEqual({ steps: 4, cfg: 1 });
    });
  });
});

describe('a picture from outside as the reference image (--ref-image)', () => {
  /** A JPEG's header and nothing else: SOI, a JFIF segment, a table, a frame header of the marker given, a scan. */
  const jpeg = (width: number, height: number, frame = 0xc0): Uint8Array =>
    Uint8Array.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Array<number>(14).fill(0),
      0xff, 0xc4, 0x00, 0x05, 0x00, 0x00, 0x00, // a Huffman table before the frame header, whose marker is not one
      0xff, frame, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, ...Array<number>(9).fill(0),
      0xff, 0xda, 0x00, 0x02,
    ]);
  const png = (width: number, height: number): Uint8Array => encodePng({ width, height, data: new Uint8Array(width * height * 4) });

  it('reads the format and the size of a PNG and of a JPEG from the header, whichever kind of JPEG', () => {
    expect(imageInfo(png(37, 11))).toEqual({ format: 'png', width: 37, height: 11 });
    expect(imageInfo(jpeg(4000, 3000))).toEqual({ format: 'jpeg', width: 4000, height: 3000 });
    expect(imageInfo(jpeg(1920, 1080, 0xc2))).toEqual({ format: 'jpeg', width: 1920, height: 1080 }); // progressive
    expect(imageInfo(jpeg(300, 4464, 0xc1))).toEqual({ format: 'jpeg', width: 300, height: 4464 }); // both bytes of a size are read
  });

  it('refuses what is not a PNG or a JPEG, and a header that stops short', () => {
    const gif = new TextEncoder().encode('GIF89a\u0001\u0000\u0001\u0000');
    const text = new TextEncoder().encode('a picture of a city, I promise, in more than twenty-four bytes');
    for (const [name, bytes] of [['a GIF', gif], ['text', text], ['nothing', new Uint8Array(0)], ['a cut PNG', png(8, 8).subarray(0, 20)], ['a cut JPEG', jpeg(8, 8).subarray(0, 30)], ['a JPEG with no frame header', Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0, 0])], ['a JPEG of no size', jpeg(0, 8)]] as const) {
      expect(() => imageInfo(bytes), name).toThrow(/--ref-image is a PNG or a JPEG file/);
    }
  });

  it('covers the picture and cuts it to size from the middle, never stretching it', () => {
    expect(coverBox(1920, 1080, 1280, 704)).toEqual({ scaledWidth: 1280, scaledHeight: 720, cropX: 0, cropY: 8 }); // the width decides
    expect(coverBox(1000, 2000, 832, 480)).toEqual({ scaledWidth: 832, scaledHeight: 1664, cropX: 0, cropY: 592 }); // a tall one: the top and bottom go
    expect(coverBox(100, 50, 832, 480)).toEqual({ scaledWidth: 960, scaledHeight: 480, cropX: 64, cropY: 0 }); // a small wide one is made larger, and the sides go
    expect(coverBox(1280, 704, 1280, 704)).toEqual({ scaledWidth: 1280, scaledHeight: 704, cropX: 0, cropY: 0 });
    for (const [w, h] of [[3001, 1999], [17, 900], [1280, 705], [641, 353]] as const) {
      const box = coverBox(w, h, 1280, 704);
      expect(box.scaledWidth).toBeGreaterThanOrEqual(1280);
      expect(box.scaledHeight).toBeGreaterThanOrEqual(704);
      expect(box.cropX + 1280).toBeLessThanOrEqual(box.scaledWidth);
      expect(box.cropY + 704).toBeLessThanOrEqual(box.scaledHeight);
      expect(Math.abs(box.scaledWidth / box.scaledHeight - w / h) / (w / h)).toBeLessThan(0.01); // the proportions are the picture's
    }
  });
});

describe('the one summary of a run of correlations (the clip, a window and the pack\'s own frames)', () => {
  it('rounds the worst and the median once and the same way, so a part cannot read lower than the whole it is cut from', () => {
    // 0.69249 rounds to 0.692; rounded to four places first (0.6925) and then to three it would read 0.693, which is what two roundings do
    const clip = [0.8123, 0.69249, 0.7511, 0.9, 0.6955];
    const whole = readingOf(clip);
    expect(whole).toEqual({ worstCorrelation: 0.692, worstFrame: 1, medianCorrelation: 0.751 });
    // a part is rounded as the whole is: the lowest of the parts is the whole's, and the frame number is the clip's
    const a = readingOf(clip.slice(0, 3), 0);
    const b = readingOf(clip.slice(3), 3);
    expect(Math.min(a.worstCorrelation, b.worstCorrelation)).toBe(whole.worstCorrelation);
    expect(a.worstFrame).toBe(1);
    expect(b.worstFrame).toBe(4);
    // the same list, listed rounded, gives the same worst: the per-frame list the report keeps and the summary never disagree
    expect(Math.min(...clip.map((c) => Math.round(c * 1000) / 1000))).toBe(whole.worstCorrelation);
  });

  it('takes the median of an even count as the mean of the middle two, as the gate does, and reads a single frame as itself', () => {
    expect(readingOf([0.5, 0.9, 0.7, 0.6]).medianCorrelation).toBe(0.65);
    expect(readingOf([0.9, 0.5]).medianCorrelation).toBe(0.7);
    expect(readingOf([0.8376])).toEqual({ worstCorrelation: 0.838, worstFrame: 0, medianCorrelation: 0.838 });
  });
});

describe('which moments the contact image shows', () => {
  const flat = (n: number, v: number): number[] => Array.from({ length: n }, () => v);

  it('shows the first frame, a third in, two thirds in and the last when every frame passed', () => {
    expect(contactMoments(81, flat(81, 0.8), 0.65)).toEqual([0, 27, 53, 80]);
    expect(contactMoments(5, flat(5, 0.8), 0.65)).toEqual([0, 1, 3, 4]);
  });

  it('swaps two thirds in for the worst frame when that frame is under the bar, and for nothing when it is not', () => {
    const corr = flat(81, 0.8);
    corr[52] = 0.115;
    expect(contactMoments(81, corr, 0.65)).toEqual([0, 27, 40, 52, 80]); // 40: the frame that passed nearest the middle, to read the failure against
    corr[52] = 0.7; // the worst frame is above the bar: nothing failed
    expect(contactMoments(81, corr, 0.65)).toEqual([0, 27, 53, 80]);
  });

  it('adds the frame that passed nearest the middle of the clip, skipping the ones that failed and the ones already shown', () => {
    const corr = flat(81, 0.8);
    corr[52] = 0.115;
    corr[40] = 0.2;
    corr[39] = 0.3;
    expect(contactMoments(81, corr, 0.65)).toEqual([0, 27, 41, 52, 80]); // 41 is one from the middle, 38 is two
    corr[41] = 0.4;
    expect(contactMoments(81, corr, 0.65)).toEqual([0, 27, 38, 52, 80]);
    const near = flat(81, 0.8); // the middle is the worst frame itself: the next nearest passing frame is added
    near[40] = 0.1;
    expect(contactMoments(81, near, 0.65)).toEqual([0, 27, 39, 40, 80]);
    expect(contactMoments(5, [0.8, 0.8, 0.1, 0.8, 0.8], 0.65)).toEqual([0, 1, 2, 3, 4]); // the middle (2) is the failure: 3 is the nearest passing frame not shown
  });

  it('adds no passing frame when none passed', () => {
    expect(contactMoments(81, flat(81, 0.2), 0.65)).toEqual([0, 27, 80]);
    expect(contactMoments(5, flat(5, 0.2), 0.65)).toEqual([0, 1, 4]);
  });

  it('takes a bar for every frame: the worst frame is the one furthest under its own bar, and a frame that passed is one over its own', () => {
    const corr = flat(81, 0.8);
    const bars = flat(81, 0.65);
    expect(contactMoments(81, corr, bars)).toEqual([0, 27, 53, 80]); // nothing under its bar
    corr[10] = 0.55; // under 0.65, but this frame's bar is 0.45: it passed
    bars[10] = 0.45;
    expect(contactMoments(81, corr, bars)).toEqual([0, 27, 53, 80]);
    corr[60] = 0.62; // 0.03 under its bar of 0.65
    corr[20] = 0.30; // 0.35 under its bar of 0.65: further under, though 60 is not the higher correlation
    expect(contactMoments(81, corr, bars)).toEqual([0, 20, 27, 40, 80]); // 20 is the worst; 40 the passing frame nearest the middle
    bars[20] = 0.05; // the bar of frame 20 falls: 60 is now the failing frame
    expect(contactMoments(81, corr, bars)).toEqual([0, 27, 40, 60, 80]);
    expect(contactMoments(81, corr, flat(81, 0.65))).toEqual(contactMoments(81, corr, 0.65)); // the same bar for every frame is the one number
  });

  it('counts a frame with no number as the worst, and does not repeat a moment', () => {
    const corr = flat(81, 0.8);
    corr[0] = Number.NaN;
    expect(contactMoments(81, corr, 0.65)).toEqual([0, 27, 40, 80]);
    expect(contactMoments(1, [0.2], 0.65)).toEqual([0]);
    expect(contactMoments(0, [], 0.65)).toEqual([]);
  });
});

describe('the command line', () => {
  const tmp: string[] = [];
  const outDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'neural-cli-'));
    tmp.push(dir);
    return dir;
  };
  afterAll(async () => {
    await Promise.all(tmp.map((d) => rm(d, { recursive: true, force: true })));
  });
  const call = async (argv: string[]) => {
    const lines: string[] = [];
    const errs: string[] = [];
    const code = await main(argv, (l) => lines.push(l), (l) => errs.push(l));
    return { code, out: lines.join('\n'), err: errs.join('\n') };
  };

  it('drops the `--` pnpm puts first', () => {
    expect(withoutLeadingDashes(['--', '--dry'])).toEqual(['--dry']);
    expect(withoutLeadingDashes(['--dry'])).toEqual(['--dry']);
  });

  it('prints the usage and exits 0 for --help, with the one command the README gives', async () => {
    const r = await call(['--help']);
    expect(r.code).toBe(0);
    expect(r.out).toBe(USAGE);
    expect(USAGE).toContain('--url');
    expect(USAGE).toContain('--dry');
    expect(USAGE).toContain(MODEL_FILES.unet);
    for (const file of [MODEL_FILES_14B.unet, MODEL_FILES_14B.unetLow, MODEL_FILES_14B.vae, LIGHTNING_FILES.high, LIGHTNING_FILES.low]) expect(USAGE).toContain(file);
    expect(USAGE).toContain('--model <size>');
    expect(USAGE).toContain('image-to-video LoRAs'); // what the lightning LoRAs are, where the flag is
  });

  it('exits 2 and says what is missing', async () => {
    const noOut = await call(['--dry']);
    expect(noOut.code).toBe(2);
    expect(noOut.err).toContain('--out <dir> is required');
    const dir = await outDir();
    const noWorker = await call(['--out', dir]);
    expect(noWorker.code).toBe(2);
    expect(noWorker.err).toContain('--url');
    expect(noWorker.err).toContain('--dry');
  });

  it('refuses frames from disk together with a worker or a fake one, with a frame count that is not the directory\'s, and with its own output folder', async () => {
    const dir = await outDir();
    const frames = await outDir();
    await Promise.all(['a.png', 'b.png'].map((n) => writeFile(join(frames, n), new Uint8Array([1]))));
    const dry = await call(['--out', dir, '--frames-dir', frames, '--dry']);
    expect(dry.code).toBe(2);
    expect(dry.err).toContain('calls no worker');
    const url = await call(['--out', dir, '--frames-dir', frames, '--url', 'http://127.0.0.1:1']);
    expect(url.code).toBe(2);
    expect(url.err).toContain('calls no worker');
    const count = await call(['--out', dir, '--frames-dir', frames, '--frames', '5']);
    expect(count.code).toBe(2);
    expect(count.err).toContain('holds 2 PNG frames and the request is 5');
    const mine = await call(['--out', frames, '--frames-dir', join(frames, 'frames'), '--frames', '2']);
    expect(mine.code).toBe(2);
    expect(mine.err).toContain('may not be <out>/frames');
  });

  it('says in its usage that frames already on disk need no worker', () => {
    expect(USAGE).toContain('--frames-dir <dir>');
    expect(USAGE).toContain('frames already on disk');
  });

  it('exits 2 for a fraction where a whole number belongs, and for a size the conditioning node does not step by', async () => {
    const dir = await outDir();
    for (const [args, word] of [
      [['--seed', '1.5'], '--seed is a whole number, 0 or more'],
      [['--seed=-1'], '--seed is a whole number, 0 or more'],
      [['--frames', '4.5'], '--frames is a whole number, 1 or more'],
      [['--steps', '20.5'], '--steps is a whole number, 1 or more'],
      [['--fps', '0'], '--fps is a whole number, 1 or more'],
      [['--size', '1000x700'], '--size is two multiples of 16'],
      [['--size', '8x480'], '--size is two multiples of 16, 16 or more'],
      [['--size', '0x0'], '--size is two multiples of 16, 16 or more'],
    ] as const) {
      const bad = await call(['--out', dir, '--dry', ...args]);
      expect(bad.code, args.join(' ')).toBe(2);
      expect(bad.err, args.join(' ')).toContain(word);
    }
  });

  it('exits 2 for a reference picture and a reference frame at once, for a picture that is not one, and for one that is not there', async () => {
    const dir = await outDir();
    const notes = join(dir, 'notes.txt');
    await writeFile(notes, 'not a picture, only words, and more than twenty-four bytes of them');
    const both = await call(['--out', dir, '--dry', '--ref-image', notes, '--ref-frame', 'none']);
    expect(both.code).toBe(2);
    expect(both.err).toContain('--ref-image and --ref-frame both say what the reference image is');
    const empty = await call(['--out', dir, '--dry', '--ref-image=']);
    expect([empty.code, empty.err]).toEqual([2, expect.stringContaining('--ref-image wants a PNG or JPEG file')]);
    const text = await call(['--out', dir, '--dry', '--ref-image', notes]);
    expect([text.code, text.err]).toEqual([2, expect.stringContaining('--ref-image is a PNG or a JPEG file')]);
    const missing = await call(['--out', dir, '--dry', '--ref-image', join(dir, 'nowhere.png')]);
    expect([missing.code, missing.err]).toEqual([2, expect.stringContaining('--ref-image: cannot read the file')]);
    const wrong = await call(['--out', dir, '--dry', '--ref-frame', 'middle']);
    expect([wrong.code, wrong.err]).toEqual([2, expect.stringContaining('first, mid, k<n> (a place in the clip), a flight frame number or none')]);
  });

  it('says in its usage what no reference and a reference picture are', () => {
    expect(USAGE).toMatch(/--ref-frame <which>[\s\S]*none: no reference image at all/);
    expect(USAGE).toMatch(/--ref-image <file>[\s\S]*PNG or JPEG[\s\S]*cut to size from the middle[\s\S]*every window's reference/);
  });

  it('exits 2 for guidance of the two samplers without the pair, for LoRA strengths without --lightning, and for words where a number belongs', async () => {
    const dir = await outDir();
    for (const [args, word] of [
      [['--cfg-high', '3'], '--model 14b'],
      [['--cfg-low', '1'], '--model 14b'],
      [['--model', '14b', '--lora-strength-high', '0.5'], '--lightning'],
      [['--model', '14b', '--lora-strength-low', '0.5'], '--lightning'],
      [['--model', '14b', '--cfg-high', 'strong'], "--cfg-high wants a number, got 'strong'"],
      [['--model', '14b', '--lightning', '--lora-strength-low', 'half'], "--lora-strength-low wants a number, got 'half'"],
    ] as const) {
      const bad = await call(['--out', dir, '--dry', ...args]);
      expect(bad.code, args.join(' ')).toBe(2);
      expect(bad.err, args.join(' ')).toContain(word);
    }
  });

  it('says in its usage what the two guidance and the two LoRA strength flags are', () => {
    expect(USAGE).toMatch(/--cfg-high <x>[\s\S]*high-noise sampler alone[\s\S]*--cfg-low <x>/);
    expect(USAGE).toMatch(/--lora-strength-high <x>[\s\S]*-100 to 100 \(default 1\)[\s\S]*--lora-strength-low <x>/);
  });

  it('exits 2 for a worker and a fake worker at once, for a frame count Wan cannot make, and for words where a number belongs', async () => {
    const dir = await outDir();
    const both = await call(['--out', dir, '--dry', '--url', 'http://127.0.0.1:1']);
    expect(both.code).toBe(2);
    expect(both.err).toContain('drop --url');
    const odd = await call(['--out', dir, '--url', 'http://127.0.0.1:1', '--frames', '80']);
    expect(odd.code).toBe(2);
    expect(odd.err).toContain('4k + 1');
    const nan = await call(['--out', dir, '--dry', '--seed', 'one']);
    expect(nan.code).toBe(2);
    expect(nan.err).toContain('--seed wants a number');
    const size = await call(['--out', dir, '--dry', '--size', '1280']);
    expect(size.code).toBe(2);
    expect(size.err).toContain('WxH');
    const sampler = await call(['--out', dir, '--dry', '--sampler', 'Uni PC']);
    expect(sampler.code).toBe(2);
    expect(sampler.err).toContain('--sampler wants a name as ComfyUI spells it');
    const scheduler = await call(['--out', dir, '--dry', '--scheduler', '']);
    expect(scheduler.code).toBe(2);
    expect(scheduler.err).toContain('--scheduler wants a name');
    const control = await call(['--out', dir, '--dry', '--control', 'canny']);
    expect(control.code).toBe(2);
    expect(control.err).toContain('--control is one of depth, edges, depth-edges, edges-over-depth');
    expect((await call(['--out', dir, '--dry', '--crease', '0'])).err).toContain('--crease is an angle');
    expect((await call(['--out', dir, '--dry', '--lod=-2'])).err).toContain('--lod is a size');
    expect((await call(['--out', dir, '--dry', '--facet-px=-1'])).err).toContain('--facet-px is a size');
    expect((await call(['--out', dir, '--dry', '--window', '10..5'])).err).toContain('--window a..b wants two flight frames');
    expect((await call(['--out', dir, '--dry', '--window', '10..200'])).err).toContain('--window a..b wants two flight frames');
    expect((await call(['--out', dir, '--dry', '--window', '10-20'])).err).toContain('--window wants a..b');
    expect((await call(['--out', dir, '--dry', '--window', '0..40', '--from', '3'])).err).toContain('--window and --from');
    expect((await call(['--out', dir, '--dry', '--window', '0..40', '--frames', '9'])).err).toContain('--window sets the number of frames');
    expect((await call(['--out', dir, '--dry', '--from', '2.5'])).err).toContain('--from is a whole number');
    expect((await call(['--out', dir, '--dry', '--windows', '0'])).err).toContain('--windows is a whole number');
    // a window of the stretch that does not divide: refused before anything is rendered
    const notAll = await call(['--out', dir, '--dry', '--window', '0..40', '--windows', '3']);
    expect(notAll.code).toBe(2);
    expect(notAll.err).toContain('multiple of 3');
    const notFour = await call(['--out', dir, '--url', 'http://127.0.0.1:9', '--frames', '50', '--windows', '2']);
    expect(notFour.err).toContain('4k + 1');
    expect(notFour.err).toContain('to a window');
    const map = await call(['--out', dir, '--dry', '--depth-map', 'clamp']);
    expect(map.code).toBe(2);
    expect(map.err).toContain('--depth-map is one of minmax, frame, clip');
    const codec = await call(['--out', dir, '--dry', '--control-codec', 'h265']);
    expect(codec.code).toBe(2);
    expect(codec.err).toContain('--control-codec is one of h264, lossless');
    // --init and --denoise go together, and denoise 1 would ignore the frames it starts from: refused before anything is rendered
    expect((await call(['--out', dir, '--dry', '--init', 'beauty'])).err).toContain('--init beauty needs --denoise');
    expect((await call(['--out', dir, '--dry', '--denoise', '0.3'])).err).toContain('give --init beauty with it');
    expect((await call(['--out', dir, '--dry', '--init', 'beauty', '--denoise', '1'])).err).toContain('above 0 and under 1');
    expect((await call(['--out', dir, '--dry', '--init', 'beauty', '--denoise', '0'])).err).toContain('above 0 and under 1');
    expect((await call(['--out', dir, '--dry', '--init', 'beauty', '--denoise', 'x'])).err).toContain('--denoise wants a number');
    expect((await call(['--out', dir, '--dry', '--init', 'noise', '--denoise', '0.3'])).err).toContain('--init is beauty');
    expect((await call(['--out', dir, '--frames-dir', dir, '--init', 'beauty', '--denoise', '0.3'])).err).toContain('--init has no effect with --frames-dir');
    // the 14B pair: the model is one of two, and the flags that belong to it or to --lightning are refused without it, before anything is rendered
    expect((await call(['--out', dir, '--dry', '--model', '13b'])).err).toContain('--model is one of 5b, 14b');
    expect((await call(['--out', dir, '--dry', '--lightning'])).err).toContain('--lightning is the 4-step LoRAs of the 14B pair: give --model 14b');
    expect((await call(['--out', dir, '--dry', '--model', '5b', '--lightning'])).err).toContain('give --model 14b');
    expect((await call(['--out', dir, '--dry', '--unet-low', 'x.safetensors'])).err).toContain('--unet-low is the low-noise model of the 14B pair');
    expect((await call(['--out', dir, '--dry', '--model', '14b', '--lora-high', 'x.safetensors'])).err).toContain('are the LoRAs of --lightning');
    expect((await call(['--out', dir, '--dry', '--model', '14b', '--steps', '1'])).err).toContain('--steps is 2 or more');
    const unknown = await call(['--out', dir, '--bogus']);
    expect(unknown.code).toBe(2);
  });
});

describe('the controls the shape gate is held to', () => {
  // a 16x8 picture with a bright square on the left half, so a shift and a mirror both change it
  const picture = (): Rgba => {
    const data = new Uint8Array(16 * 8 * 4).fill(255);
    for (let y = 0; y < 8; y += 1) for (let x = 0; x < 16; x += 1) if (x < 6 && y > 1 && y < 6) data.set([240, 200, 40], (y * 16 + x) * 4);
    return { width: 16, height: 8, data };
  };

  it('names eight controls, each as long as the clip it is made from, and keeps the clip itself as the first', () => {
    const own = [picture(), picture(), picture()];
    const clips = controlClips(own, own);
    expect(clips.map((c) => c.name)).toEqual(['own', 'regrade', 'other-seed', 'shift-6px', 'shift-12px', 'shift-24px', 'mirror', 'mush']);
    for (const clip of clips) {
      expect(clip.frames).toHaveLength(3);
      expect(clip.frames[0]).toMatchObject({ width: 16, height: 8 });
    }
    expect(clips[0]!.frames).toBe(own);
  });

  it('adds the two that hold the pack\'s answer without being a restyle when it is given them, after the rest', () => {
    const own = [picture(), picture()];
    const clips = controlClips(own, own, { controlVideo: own.map(mirrored), geometry: own.map(() => edgeRender(new Uint8Array(16 * 8).fill(1), 16, 8)) });
    expect(clips.map((c) => c.name).slice(-3)).toEqual(['mush', 'control-video', 'geometry-edges']);
    expect(clips.every((c) => c.frames.length === 2)).toBe(true);
    expect(controlClips(own, own)).toHaveLength(8);
  });

  it('draws the geometry\'s edges white on black', () => {
    const edges = new Uint8Array(4 * 2);
    edges[1] = edges[6] = 1;
    const img = edgeRender(edges, 4, 2);
    expect([...img.data.subarray(0, 8)]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    expect([...img.data.subarray(24, 28)]).toEqual([255, 255, 255, 255]);
    expect(img.data[3]).toBe(255);
  });

  it('moves and flips the picture, and does not change the clip it was made from', () => {
    const before = picture();
    const copy = new Uint8Array(before.data);
    expect(shifted(before, 3).data).not.toEqual(before.data);
    expect(mirrored(before).data).not.toEqual(before.data);
    expect(mirrored(mirrored(before)).data).toEqual(before.data);
    expect(before.data).toEqual(copy);
  });

  it('reads a control in one line: lowest frame with its flight frame, median, highest, and how many fall under the bar', () => {
    const reading = { name: 'shift-6px', frames: [{ frame: 0, correlation: 0.7 }, { frame: 60, correlation: 0.5 }, { frame: 100, correlation: 0.6 }, { frame: 179, correlation: 0.9 }] };
    const line = describeReading(reading, 0.65);
    expect(line).toContain('shift-6px');
    expect(line).toContain('min 0.500 (flight frame 60)');
    expect(line).toContain('max 0.900');
    expect(line).toContain('under the bar 2/4');
    expect(line).toContain('flight frames <= 120');
    expect(line).toContain('under the bar 2/3'); // the same control without the last frame
    const late = describeReading({ name: 'late', frames: [{ frame: 150, correlation: 0.8 }] }, 0.65);
    expect(late).not.toContain('flight frames <=');
    expect(late).not.toContain('edge strength');
    const read = describeReading({ ...reading, extras: { strengthMedian: 0.6, strengthLowest: 0.25, bodiesSeen: 100, bodiesKept: 90, bodiesKeptWorstFrame: 0.5 } }, 0.65);
    expect(read).toContain('edge strength median 0.600 lowest 0.250');
    expect(read).toContain('kept 90/100');
    expect(read).toContain('the fewest in one frame 0.500 of its bodies');
  });

  it('counts the frames under the pack\'s own bar next to those under the bar, when the reading holds the bar of every frame', () => {
    const reading = {
      name: 'shift-6px',
      frames: [{ frame: 0, correlation: 0.7, bar: 0.65 }, { frame: 60, correlation: 0.5, bar: 0.45 }, { frame: 100, correlation: 0.6, bar: 0.65 }, { frame: 179, correlation: 0.9, bar: 0.65 }],
    };
    const line = describeReading(reading, 0.65);
    expect(line).toContain('under the bar 2/4; under the pack\'s own bar 1/4');
    expect(describeReading({ ...reading, frames: reading.frames.map(({ frame, correlation }) => ({ frame, correlation })) }, 0.65)).not.toContain('own bar'); // no bars, no count
  });

  it('prints its usage for --help and exits 2 without a directory or with a size it cannot read', async () => {
    const lines: string[] = [];
    const errs: string[] = [];
    expect(await controlsMain(['--help'], (l) => lines.push(l), (l) => errs.push(l))).toBe(0);
    expect(lines.join('\n')).toContain('controls --out <dir>');
    expect(await controlsMain([], (l) => lines.push(l), (l) => errs.push(l))).toBe(2);
    expect(errs.join('\n')).toContain('--out <dir> is required');
    expect(await controlsMain(['--out', 'x', '--size', '1280'], (l) => lines.push(l), (l) => errs.push(l))).toBe(2);
    expect(errs.join('\n')).toContain('WxH');
  });
});
