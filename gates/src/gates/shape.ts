/**
 * shape: did a video model keep the geometry the control pack knows exactly?
 *
 * The city flight is code, so for every frame the pack holds the answer a model has to respect: which pixels are sky, where one
 * body ends and another begins, where the depth jumps. A model that restyles the frame under depth control may change every
 * colour and texture; it may not move the shapes. This gate holds an output frame against that answer with no model of its own
 * (no depth estimator, no segmenter):
 *
 *   geometry edges  from the pack: a pixel and its neighbour are different bodies (the id mask), or the depth jumps by more
 *                   than a share of itself. The sky silhouette is among them: it is where an id meets the sky id.
 *   output edges    from the frame: the luminance gradient, where it is far enough above the frame's own contrast.
 *   score           the correlation of the two edge maps once each is blurred by about the tolerance. Zero-mean, so a picture
 *                   with edges everywhere (noise) or none (a blur, a black frame) scores about 0 however dense the geometry is;
 *                   smooth in the offset, so a picture slid by a few tolerances scores far below one that is not.
 *
 * The first attempt was an edge F1 within a pixel tolerance. Its recall and precision are still reported, to say whether a model
 * lost the outline or invented one, but they do not decide: in a frame full of small spheres an outline lies near any pixel, and
 * noise scored 0.92 on the densest frame against 0.97 for the picture itself. A silhouette IoU from an Otsu split of the output
 * was tried too and dropped: on the pack's own beauty frames it read 0.28 to 0.58, because the aurora is the brightest thing in
 * a frame and the city under it is dark.
 *
 * The clip is judged on its WORST frame, not its mean: a model that holds the shapes for 80 frames and loses them for one has
 * lost them. Everything here is a pure function over arrays; reading the pack and the frames is `shape-check.ts`.
 */
import { DEFAULTS, type Thresholds } from '../thresholds.ts';
import { median, round } from '../stats.ts';
import type { GateResult } from '../types.ts';

// -- the pack's side ------------------------------------------------------------------------------------------------------------

export interface TruthInput {
  readonly width: number;
  readonly height: number;
  /** The pack's depth codes: 0 no geometry, 1..65535 log-encoded between `near` and `far`. */
  readonly depth: Uint16Array;
  /** The pack's id mask: one id per pixel, `skyId` for nothing solid. */
  readonly ids: Uint8Array;
  readonly near: number;
  readonly far: number;
  readonly skyId: number;
}

export interface Truth {
  readonly width: number;
  readonly height: number;
  /** 1 where the geometry has an edge: the pixel and its neighbour are different bodies, or at different depths. */
  readonly edges: Uint8Array;
  /** 1 where there is anything solid. */
  readonly solid: Uint8Array;
}

const DEPTH_CODES = 65534; // code 1..65535, see city/src/pack.ts

/**
 * Whether two neighbouring pixels (their indexes) are different bodies or at different depths: the test every geometry edge is made
 * of, and what tells one body from the next to a reader of the pack (the neural chapter's control video uses it to find small bodies).
 */
export function apartTest(input: Pick<TruthInput, 'depth' | 'ids' | 'near' | 'far'>, depthJump: number): (p: number, q: number) => boolean {
  const { depth, ids, near, far } = input;
  const jumpCodes = depthJump / (Math.log(far / near) / DEPTH_CODES);
  return (p, q) => ids[p] !== ids[q] || (depth[p]! > 0 && depth[q]! > 0 && Math.abs(depth[p]! - depth[q]!) > jumpCodes);
}

/**
 * The geometry edges of one pack frame. A pixel and its right or lower neighbour are an edge when their ids differ, or when both
 * have depth and the depth differs by more than `depthJump` of itself (a log code step is a fixed fraction of z, so the test is
 * one subtraction on the codes). Both pixels of the pair are marked: the outline is two pixels thick, which the tolerance covers.
 */
export function truthOf(input: TruthInput, depthJump: number): Truth {
  const { width, height, ids, skyId } = input;
  const edges = new Uint8Array(width * height);
  const solid = new Uint8Array(width * height);
  const apartPixels = apartTest(input, depthJump);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      solid[p] = ids[p] === skyId ? 0 : 1;
      for (const q of [x + 1 < width ? p + 1 : -1, y + 1 < height ? p + width : -1]) {
        if (q < 0) continue;
        if (apartPixels(p, q)) {
          edges[p] = 1;
          edges[q] = 1;
        }
      }
    }
  }
  return { width, height, edges, solid };
}

// -- the output's side ----------------------------------------------------------------------------------------------------------

/** A 3 x 3 box blur with the edge pixels repeated: enough to keep film grain and one-pixel sparkle from reading as outline. */
function blur3(src: Uint8Array, width: number, height: number): Float32Array {
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const l = y * width + Math.max(0, x - 1);
      const c = y * width + x;
      const r = y * width + Math.min(width - 1, x + 1);
      tmp[c] = (src[l]! + src[c]! + src[r]!) / 3;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const up = Math.max(0, y - 1) * width;
    const mid = y * width;
    const down = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x += 1) out[mid + x] = (tmp[up + x]! + tmp[mid + x]! + tmp[down + x]!) / 3;
  }
  return out;
}

/** The gradient magnitude (Sobel, scaled so a clean one-pixel step of N levels reads N / 2) of a luma picture, blurred first. */
export function gradient(luma: Uint8Array, width: number, height: number): Float32Array {
  const g = blur3(luma, width, height);
  const out = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      const gx = (g[p - width + 1]! + 2 * g[p + 1]! + g[p + width + 1]!) - (g[p - width - 1]! + 2 * g[p - 1]! + g[p + width - 1]!);
      const gy = (g[p + width - 1]! + 2 * g[p + width]! + g[p + width + 1]!) - (g[p - width - 1]! + 2 * g[p - width]! + g[p - width + 1]!);
      out[p] = Math.hypot(gx, gy) / 8;
    }
  }
  return out;
}

/** The value `share` of the way up the sorted values (0.99: the level 1 % of them exceed), by a 1024-bucket histogram. */
function quantile(values: Float32Array, share: number): number {
  let max = 0;
  for (const v of values) if (v > max) max = v;
  if (max === 0) return 0;
  const buckets = new Uint32Array(1024);
  for (const v of values) buckets[Math.min(1023, Math.floor((v / max) * 1024))]! += 1;
  let seen = 0;
  const want = share * values.length;
  for (let b = 0; b < 1024; b += 1) {
    seen += buckets[b]!;
    if (seen >= want) return ((b + 1) / 1024) * max;
  }
  return max;
}

/**
 * The luminance edges of an output frame: where the gradient is at least `minStep` levels (so noise in a flat or dark picture is
 * not outline) and at least `relative` of the frame's own 99th percentile (so a re-graded, brighter or flatter picture is judged
 * by its own contrast, not by the pack's).
 */
export function lumaEdges(luma: Uint8Array, width: number, height: number, minStep: number, relative: number): Uint8Array {
  const g = gradient(luma, width, height);
  const level = Math.max(minStep, relative * quantile(g, 0.99));
  const edges = new Uint8Array(width * height);
  for (let p = 0; p < edges.length; p += 1) edges[p] = g[p]! >= level ? 1 : 0;
  return edges;
}

// -- comparing two outlines -----------------------------------------------------------------------------------------------------

/**
 * Distance of every pixel to the nearest marked pixel, in thirds of a pixel (a 3-4 chamfer: 3 straight, 4 diagonal, within 8 % of
 * the true distance), by two sweeps. A picture with nothing marked is "very far" everywhere.
 */
export function chamfer(marked: Uint8Array, width: number, height: number): Uint16Array {
  const far = 0xffff;
  const d = new Uint16Array(width * height);
  for (let p = 0; p < d.length; p += 1) d[p] = marked[p] ? 0 : far;
  const at = (x: number, y: number, step: number, from: number): number => (from === far ? far : Math.min(far, from + step));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      let v = d[p]!;
      if (x > 0) v = Math.min(v, at(x, y, 3, d[p - 1]!));
      if (y > 0) {
        v = Math.min(v, at(x, y, 3, d[p - width]!));
        if (x > 0) v = Math.min(v, at(x, y, 4, d[p - width - 1]!));
        if (x + 1 < width) v = Math.min(v, at(x, y, 4, d[p - width + 1]!));
      }
      d[p] = v;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const p = y * width + x;
      let v = d[p]!;
      if (x + 1 < width) v = Math.min(v, at(x, y, 3, d[p + 1]!));
      if (y + 1 < height) {
        v = Math.min(v, at(x, y, 3, d[p + width]!));
        if (x + 1 < width) v = Math.min(v, at(x, y, 4, d[p + width + 1]!));
        if (x > 0) v = Math.min(v, at(x, y, 4, d[p + width - 1]!));
      }
      d[p] = v;
    }
  }
  return d;
}

export interface EdgeScore {
  /** Share of the geometry's edge pixels with an output edge within the tolerance. */
  readonly recall: number;
  /** Share of the output's edge pixels with a geometry edge within the tolerance. */
  readonly precision: number;
  readonly f1: number;
  readonly truthPixels: number;
  readonly outputPixels: number;
}

export function compareEdges(truth: Uint8Array, output: Uint8Array, width: number, height: number, tolPx: number): EdgeScore {
  const tol = Math.round(tolPx * 3);
  const toTruth = chamfer(truth, width, height);
  const toOutput = chamfer(output, width, height);
  let truthPixels = 0;
  let recalled = 0;
  let outputPixels = 0;
  let precise = 0;
  for (let p = 0; p < truth.length; p += 1) {
    if (truth[p]) {
      truthPixels += 1;
      if (toOutput[p]! <= tol) recalled += 1;
    }
    if (output[p]) {
      outputPixels += 1;
      if (toTruth[p]! <= tol) precise += 1;
    }
  }
  const recall = truthPixels > 0 ? recalled / truthPixels : 0;
  const precision = outputPixels > 0 ? precise / outputPixels : 0;
  return { recall, precision, f1: recall + precision > 0 ? (2 * recall * precision) / (recall + precision) : 0, truthPixels, outputPixels };
}

// -- softening and correlating --------------------------------------------------------------------------------------------------

/** A box blur of radius `r` run three times: close to a Gaussian of sigma about 0.8 r + 0.5 pixels, and exact in linear time. */
export function soften(map: Uint8Array, width: number, height: number, r: number): Float32Array {
  const a = Float32Array.from(map);
  const tmp = new Float32Array(a.length);
  const n = 2 * r + 1;
  for (let pass = 0; pass < 3; pass += 1) {
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let s = 0;
      for (let k = -r; k <= r; k += 1) s += a[row + Math.min(width - 1, Math.max(0, k))]!;
      for (let x = 0; x < width; x += 1) {
        tmp[row + x] = s / n;
        s += a[row + Math.min(width - 1, x + r + 1)]! - a[row + Math.max(0, x - r)]!;
      }
    }
    for (let x = 0; x < width; x += 1) {
      let s = 0;
      for (let k = -r; k <= r; k += 1) s += tmp[Math.min(height - 1, Math.max(0, k)) * width + x]!;
      for (let y = 0; y < height; y += 1) {
        a[y * width + x] = s / n;
        s += tmp[Math.min(height - 1, y + r + 1) * width + x]! - tmp[Math.max(0, y - r) * width + x]!;
      }
    }
  }
  return a;
}

/** Pearson correlation of two pictures; 0 when either has no variation at all (nothing to correlate is not agreement). */
export function correlation(a: Float32Array, b: Float32Array): number {
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < a.length; i += 1) {
    ma += a[i]!;
    mb += b[i]!;
  }
  ma /= a.length;
  mb /= b.length;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]! - ma;
    const y = b[i]! - mb;
    sab += x * y;
    saa += x * x;
    sbb += y * y;
  }
  return saa > 1e-12 && sbb > 1e-12 ? sab / Math.sqrt(saa * sbb) : 0;
}

// -- two more readings of an output frame, never judged ---------------------------------------------------------------------------

/**
 * How hard the picture's edges are drawn where the geometry has a silhouette: the mean gradient magnitude (`gradient`) along the
 * geometry's edge pixels (where one body meets another or the sky, or the depth jumps), in the output and in the pack's own render of
 * the same frame, and their ratio. The correlation says whether the edges are where the geometry puts them; this says whether they
 * are as hard as the render's there. A model that keeps the layout and paints every sphere as a soft blob keeps the correlation longer
 * than it keeps this. Unitless; 1 is as hard as the render, which a copy of the render reads exactly.
 */
export interface EdgeStrength {
  readonly output: number;
  readonly pack: number;
  readonly ratio: number;
  readonly pixels: number;
}

export function edgeStrength(output: Uint8Array, packLuma: Uint8Array, geometryEdges: Uint8Array, width: number, height: number): EdgeStrength {
  const go = gradient(output, width, height);
  const gp = gradient(packLuma, width, height);
  let [so, sp, n] = [0, 0, 0];
  for (let p = 0; p < geometryEdges.length; p += 1) {
    if (!geometryEdges[p]) continue;
    so += go[p]!;
    sp += gp[p]!;
    n += 1;
  }
  const [mo, mp] = n > 0 ? [so / n, sp / n] : [0, 0];
  return { output: mo, pack: mp, ratio: mp > 0 ? mo / mp : 0, pixels: n };
}

/** The bodies of a pack frame: every connected set of solid pixels of one id with no depth jump inside it, labelled 1..count (0 is sky). */
export interface Bodies {
  readonly width: number;
  readonly height: number;
  readonly labels: Int32Array;
  readonly count: number;
  /** Pixels of each body, indexed by label (index 0 unused). */
  readonly areas: Int32Array;
}

export function bodiesOf(input: TruthInput, depthJump: number): Bodies {
  const { width, height, ids, skyId } = input;
  const apart = apartTest(input, depthJump);
  const parent = new Int32Array(width * height);
  for (let p = 0; p < parent.length; p += 1) parent[p] = p;
  const find = (p: number): number => {
    let r = p;
    while (parent[r] !== r) r = parent[r]!;
    while (parent[p] !== r) {
      const next = parent[p]!;
      parent[p] = r;
      p = next;
    }
    return r;
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (ids[p] === skyId) continue;
      for (const q of [x + 1 < width ? p + 1 : -1, y + 1 < height ? p + width : -1]) {
        if (q < 0 || ids[q] === skyId || apart(p, q)) continue;
        const [a, b] = [find(p), find(q)];
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
    }
  }
  const labels = new Int32Array(width * height);
  const label = new Map<number, number>();
  const areas: number[] = [0];
  for (let p = 0; p < labels.length; p += 1) {
    if (ids[p] === skyId) continue;
    const root = find(p);
    let l = label.get(root);
    if (l === undefined) {
      l = areas.length;
      label.set(root, l);
      areas.push(0);
    }
    labels[p] = l;
    areas[l] = areas[l]! + 1;
  }
  return { width, height, labels, count: areas.length - 1, areas: Int32Array.from(areas) };
}

/**
 * Per body: the share of its outline (the body's pixels that touch another body or the sky) that has an output edge within the
 * tolerance. Of the bodies at least `minPx` across (an area of a disc of that diameter or more), how many were kept (half their outline
 * or more) and how well the median and the worst were. The correlation pools every body of a frame; a model that loses one sphere in
 * a hundred loses almost none of the correlation, and this names it.
 */
export interface BodyRecall {
  readonly minPx: number;
  /** Bodies of the frame that are at least `minPx` across. */
  readonly count: number;
  /** Of those, how many have half their outline or more within the tolerance of an output edge. */
  readonly kept: number;
  readonly medianRecall: number | null;
  readonly worstRecall: number | null;
}

export function bodyRecall(bodies: Bodies, outputEdges: Uint8Array, minPx: number, tolPx: number): BodyRecall {
  const { width, height, labels, areas } = bodies;
  const tol = Math.round(tolPx * 3);
  const toOutput = chamfer(outputEdges, width, height);
  const minArea = (Math.PI / 4) * minPx * minPx;
  const outline = new Int32Array(areas.length);
  const near = new Int32Array(areas.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const l = labels[p]!;
      if (l === 0 || areas[l]! < minArea) continue;
      const edge = (x > 0 && labels[p - 1] !== l) || (x + 1 < width && labels[p + 1] !== l) || (y > 0 && labels[p - width] !== l) || (y + 1 < height && labels[p + width] !== l);
      if (!edge) continue;
      outline[l] = outline[l]! + 1;
      if (toOutput[p]! <= tol) near[l] = near[l]! + 1;
    }
  }
  const recalls: number[] = [];
  for (let l = 1; l < areas.length; l += 1) if (areas[l]! >= minArea && outline[l]! > 0) recalls.push(near[l]! / outline[l]!);
  recalls.sort((a, b) => a - b);
  return {
    minPx, count: recalls.length, kept: recalls.filter((r) => r >= 0.5).length,
    medianRecall: recalls.length > 0 ? recalls[Math.floor(recalls.length / 2)]! : null, worstRecall: recalls.length > 0 ? recalls[0]! : null,
  };
}

// -- the sky: a diagnostic of colour, which the correlation cannot see --------------------------------------------------------------

/**
 * The pixels the pack marks as sky that keep `r` pixels clear of every other id (a box of side 2r + 1 round the pixel holds nothing
 * but sky; the picture's border is not an id). Clear of the bodies so that a softened edge, an anti-aliased rim or a thin strut does
 * not count as sky, only the open ground between them.
 */
export function clearSky(ids: Uint8Array, width: number, height: number, skyId: number, r: number): Uint8Array {
  const along = new Uint8Array(width * height);
  const row = new Int32Array(width + 1);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) row[x + 1] = row[x]! + (ids[y * width + x] === skyId ? 0 : 1);
    for (let x = 0; x < width; x += 1) along[y * width + x] = row[Math.min(width, x + r + 1)]! - row[Math.max(0, x - r)]! === 0 ? 1 : 0;
  }
  const clear = new Uint8Array(width * height);
  const col = new Int32Array(height + 1);
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) col[y + 1] = col[y]! + (along[y * width + x] ? 0 : 1);
    for (let y = 0; y < height; y += 1) clear[y * width + x] = col[Math.min(height, y + r + 1)]! - col[Math.max(0, y - r)]! === 0 ? 1 : 0;
  }
  return clear;
}

/**
 * Never judged. Of the pixels the pack marks as sky (kept clear of every other id, see `clearSky`), how many are lit in the output: brighter
 * than a luma constant. The correlation reads edges and no colour, so it cannot fail a sky that turned from black to blue, or grey.
 * `share` is null when no pixel is left (the frame is solid to its edges). Two limits: at a constant of 30 a dark navy sky reads as
 * unlit, so this cannot tell navy from black; and the pack's own render is no reference for a black sky, because the aurora and the
 * stars light the sky it draws late in the flight.
 */
export interface SkyReading {
  readonly pixels: number;
  readonly lit: number;
  readonly share: number | null;
}

export function skyReading(luma: Uint8Array, clear: Uint8Array, over: number): SkyReading {
  let pixels = 0;
  let lit = 0;
  for (let p = 0; p < clear.length; p += 1) {
    if (!clear[p]) continue;
    pixels += 1;
    if (luma[p]! > over) lit += 1;
  }
  return { pixels, lit, share: pixels > 0 ? lit / pixels : null };
}

// -- one frame, and the clip ----------------------------------------------------------------------------------------------------

/** A pack frame next to the one a frame answers, `offset` places away in the clip (-1 is the one before, 2 the second after). */
export interface Neighbour {
  readonly offset: number;
  readonly truth: Truth;
}

/**
 * Where the same output frame correlates best among the pack frames around its own. A DIAGNOSTIC, never judged: the gate has no
 * tolerance in time, so a model that draws the right shapes a few frames early or late fails, and this says that is what happened.
 * Offsets count places in the clip (one stride of the flight apart), not frames of the flight.
 */
export interface TemporalReading {
  /** Every offset tried, ascending, 0 (the frame's own pack frame) included. */
  readonly byOffset: readonly { readonly offset: number; readonly correlation: number }[];
  /** The offset with the highest correlation; the smaller one when two tie, 0 before any other. */
  readonly bestOffset: number;
  readonly bestCorrelation: number;
}

export interface FrameShape {
  /** The frame's number in the flight (the pack's `written` list), not its place in the clip. */
  readonly frame: number;
  /** Correlation of the softened geometry edges with the softened output edges: the number the gate judges. */
  readonly correlation: number;
  /** Recall, precision and F1 within the tolerance: diagnostics (lost outline or invented outline), not judged. */
  readonly edges: EdgeScore;
  /** Only when neighbouring pack frames were given: see TemporalReading. Not judged. */
  readonly temporal?: TemporalReading;
  /** Only when the pack's own render was given: see EdgeStrength. Not judged. */
  readonly strength?: EdgeStrength;
  /** Only when the pack's bodies were given: see BodyRecall. Not judged. */
  readonly bodies?: BodyRecall;
  /** Only when the pack's clear sky was given: see SkyReading. Not judged. */
  readonly sky?: SkyReading;
}

/** What a frame is read against besides its own geometry edges: the diagnostics that are not the gate's number. */
export interface FrameExtras {
  readonly strength?: { readonly packLuma: Uint8Array };
  readonly bodies?: { readonly bodies: Bodies; readonly minPx: number };
  /** The pack frame's clear sky (see `clearSky`), one 0 or 1 per pixel. */
  readonly sky?: { readonly clear: Uint8Array };
}

/** Pixels of the box the edge maps are softened by, and of the tolerance recall and precision use: shares of the width, at least 1. */
export const softRadius = (width: number, th: Thresholds): number => Math.max(1, Math.round(th.shapeSoftFrac * width));
export const tolerancePx = (width: number, th: Thresholds): number => Math.max(1, Math.round(th.shapeTolFrac * width));

/** A pack frame's softened edges, kept while the frame's truth is: a clip scored with neighbours reads each pack frame up to five times. */
const softened = new WeakMap<Truth, { readonly r: number; readonly map: Float32Array }>();
function softTruth(truth: Truth, r: number): Float32Array {
  const have = softened.get(truth);
  if (have && have.r === r) return have.map;
  const map = soften(truth.edges, truth.width, truth.height, r);
  softened.set(truth, { r, map });
  return map;
}

/**
 * Scores one output frame (its luma) against one pack frame. With `neighbours` it also reads the same frame against those pack
 * frames, for the temporal diagnostic; the number that is judged is always the one against `truth`.
 */
export function scoreFrame(frame: number, truth: Truth, luma: Uint8Array, th: Thresholds = DEFAULTS, neighbours: readonly Neighbour[] = [], extras: FrameExtras = {}): FrameShape {
  const { width, height } = truth;
  const out = lumaEdges(luma, width, height, th.shapeMinStep, th.shapeRelativeStep);
  const r = softRadius(width, th);
  const softOut = soften(out, width, height, r);
  const own = correlation(softTruth(truth, r), softOut);
  const result: FrameShape = {
    frame, correlation: own, edges: compareEdges(truth.edges, out, width, height, tolerancePx(width, th)),
    ...(extras.strength ? { strength: edgeStrength(luma, extras.strength.packLuma, truth.edges, width, height) } : {}),
    ...(extras.bodies ? { bodies: bodyRecall(extras.bodies.bodies, out, extras.bodies.minPx, tolerancePx(width, th)) } : {}),
    ...(extras.sky ? { sky: skyReading(luma, extras.sky.clear, th.shapeSkyLuma) } : {}),
  };
  if (neighbours.length === 0) return result;
  const byOffset = [{ offset: 0, correlation: own }, ...neighbours.map((n) => ({ offset: n.offset, correlation: correlation(softTruth(n.truth, r), softOut) }))].sort((a, b) => a.offset - b.offset);
  const nearestFirst = [...byOffset].sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset) || a.offset - b.offset);
  let best = nearestFirst[0]!;
  for (const o of nearestFirst) if (o.correlation > best.correlation) best = o;
  return { ...result, temporal: { byOffset, bestOffset: best.offset, bestCorrelation: best.correlation } };
}

export interface ShapeInput {
  readonly frames: readonly FrameShape[];
  /** What the clip and the pack disagree on before a pixel is compared (frame count, size): a message, or null. */
  readonly mismatch: string | null;
  /**
   * The pack's own render read by this same gate, one correlation per frame in clip order: what a restyle that kept every shape would
   * read, since the pack's own picture does not always reach the bar (the densest frames of a smaller picture do not). Given, a frame
   * is judged at the lower of `shapeCorrMin` and its own reading less `shapeOwnMargin`, and a frame whose own reading is not a
   * number at `shapeCorrMin`. Absent, every frame is judged at `shapeCorrMin`.
   */
  readonly own?: readonly number[];
}

/** The bar one frame is judged at: the plain bar, or when the pack's own reading of it is known, the lower of that bar and the reading less the margin. */
export function barFor(own: number | undefined, th: Thresholds = DEFAULTS): number {
  return own !== undefined && Number.isFinite(own) ? Math.min(th.shapeCorrMin, own - th.shapeOwnMargin) : th.shapeCorrMin;
}

export function gateShape(input: ShapeInput, th: Thresholds = DEFAULTS): GateResult {
  const own = input.own;
  const rule =
    `every frame: the pack's geometry edges correlate with the output's luminance edges at ${th.shapeCorrMin} or more, both softened by ` +
    `${round(th.shapeSoftFrac * 100, 2)} % of the width (a triple box blur of that radius); the worst frame decides` +
    (own ? `; on a frame where the pack's own render, read by this same gate, is under ${round(th.shapeCorrMin + th.shapeOwnMargin, 3)}, the bar is that reading less ${th.shapeOwnMargin} instead` : '');
  if (input.mismatch !== null) {
    return { id: 'shape', status: 'FAIL', measured: input.mismatch, rule, detail: [input.mismatch], data: { frames: input.frames.length } };
  }
  const frames = input.frames;
  if (frames.length === 0) return { id: 'shape', status: 'FAIL', measured: 'no frames to compare', rule, detail: [], data: { frames: 0 } };
  if (own && own.length !== frames.length) {
    const message = `the pack's own reading has ${own.length} frames, the clip ${frames.length}: it is read frame by frame`;
    return { id: 'shape', status: 'FAIL', measured: message, rule, detail: [message], data: { frames: frames.length } };
  }

  const corr = frames.map((f) => f.correlation);
  const bars = frames.map((_, i) => barFor(own?.[i], th));
  const plainBad = frames.filter((f) => !(f.correlation >= th.shapeCorrMin)); // NaN is not a pass
  const bad = frames.filter((f, i) => !(f.correlation >= bars[i]!));
  const worst = frames.reduce((a, b) => (b.correlation < a.correlation ? b : a));
  const at = (f: FrameShape): string =>
    `frame ${f.frame}: correlation ${round(f.correlation, 3)} (edge recall ${round(f.edges.recall, 3)}, precision ${round(f.edges.precision, 3)})`;
  const under = (i: number): string =>
    bars[i]! < th.shapeCorrMin ? `below ${round(bars[i]!, 3)} (the pack's own ${round(own![i]!, 3)} less ${th.shapeOwnMargin})` : `below ${th.shapeCorrMin}`;
  const detail = bad.length > 0 ? frames.flatMap((f, i) => (!(f.correlation >= bars[i]!) ? [`${at(f)} - ${under(i)}`] : [])) : [`worst: ${at(worst)}`];
  const relaxed = bars.filter((b) => b < th.shapeCorrMin).length;
  if (own) {
    detail.push(
      `the pack's own render, read by this gate, sets the bar frame by frame: ${relaxed} of ${frames.length} frames are held to its reading less ${th.shapeOwnMargin} ` +
        `(below ${th.shapeCorrMin}) instead of ${th.shapeCorrMin}; ${plainBad.length} frames are under ${th.shapeCorrMin}, ${bad.length} under their own bar`,
    );
  }
  const read = frames.filter((f) => f.temporal !== undefined);
  const elsewhere = read.filter((f) => f.temporal!.bestOffset !== 0);
  const badReach = plainBad.filter((f) => (f.temporal?.bestCorrelation ?? Number.NEGATIVE_INFINITY) >= th.shapeCorrMin);
  const offsets: Record<string, number> = {};
  for (const f of read) offsets[String(f.temporal!.bestOffset)] = (offsets[String(f.temporal!.bestOffset)] ?? 0) + 1;
  const radius = read.length > 0 ? Math.max(...read.flatMap((f) => f.temporal!.byOffset.map((o) => Math.abs(o.offset)))) : 0;
  if (read.length > 0) {
    detail.push(
      `temporal diagnostic, not judged: ${elsewhere.length} of ${read.length} frames correlate better with a pack frame up to ${radius} places away than with their own` +
        (plainBad.length > 0 ? `; ${badReach.length} of the ${plainBad.length} frames under ${th.shapeCorrMin} reach it against one of them` : ''),
    );
  }

  const hard = frames.filter((f) => f.strength !== undefined);
  const lowest = hard.length > 0 ? hard.reduce((a, b) => (b.strength!.ratio < a.strength!.ratio ? b : a)) : undefined;
  if (lowest) {
    detail.push(
      `edge strength, not judged: along the geometry's edges the output's gradient is ${round(median(hard.map((f) => f.strength!.ratio)), 2)} of the pack render's ` +
        `(median of ${hard.length} frames; lowest ${round(lowest.strength!.ratio, 2)} at frame ${lowest.frame})`,
    );
  }
  const bodied = frames.filter((f) => f.bodies !== undefined);
  const bodiesSeen = bodied.reduce((n, f) => n + f.bodies!.count, 0);
  const bodiesKept = bodied.reduce((n, f) => n + f.bodies!.kept, 0);
  const fewest = bodied.filter((f) => f.bodies!.count > 0).reduce<FrameShape | undefined>((a, b) => (a === undefined || b.bodies!.kept / b.bodies!.count < a.bodies!.kept / a.bodies!.count ? b : a), undefined);
  if (bodied.length > 0) {
    detail.push(
      `bodies of ${bodied[0]!.bodies!.minPx} px or more, not judged: ${bodiesKept} of ${bodiesSeen} (frame by frame, ${bodied.length} frames) keep half their outline or more` +
        (fewest ? `; the frame that keeps the fewest, ${fewest.frame}, keeps ${fewest.bodies!.kept} of ${fewest.bodies!.count}` : ''),
    );
  }

  const skied = frames.filter((f) => f.sky !== undefined && f.sky.share !== null);
  const skyShares = skied.map((f) => f.sky!.share!);
  const skyWorst = skied.length > 0 ? skied.reduce((a, b) => (b.sky!.share! > a.sky!.share! ? b : a)) : undefined;
  const skyOver = skied.filter((f) => f.sky!.share! > th.shapeSkyShare);
  const skyRead = frames.some((f) => f.sky !== undefined);
  if (skyRead) {
    detail.push(
      skyWorst
        ? `sky, not judged: of the pixels the pack marks as sky (kept ${round(th.shapeTolFrac * 100, 2)} % of the width clear of any other id) ${round(median(skyShares), 3)} are brighter than ${th.shapeSkyLuma} in the output at the median frame and ${round(skyWorst.sky!.share!, 3)} at the frame with the most (${skyWorst.frame}); ` +
            `${skyOver.length} of ${skied.length} frames have more than ${th.shapeSkyShare} of them lit. A dark navy sky reads as unlit at that constant, and the pack's own render is no reference for a black sky (stars and an aurora light it late in the flight)`
        : 'sky, not judged: no frame of the pack has a pixel of sky clear of its bodies',
    );
  }

  return {
    id: 'shape',
    status: bad.length === 0 ? 'PASS' : 'FAIL',
    measured:
      `${frames.length} frames; edge correlation worst ${round(worst.correlation, 3)} (frame ${worst.frame}), ` +
      `median ${round(median(corr), 3)}, best ${round(Math.max(...corr), 3)}; ${plainBad.length} below ${th.shapeCorrMin}` +
      (own ? ` (${bad.length} below the lower of that and the pack's own reading less ${th.shapeOwnMargin})` : ''),
    rule,
    detail,
    data: {
      frames: frames.length,
      worstCorrelation: round(worst.correlation, 4),
      worstFrame: worst.frame,
      medianCorrelation: round(median(corr), 4),
      failedFrames: plainBad.length,
      ...(own
        ? {
            failedFramesRelative: bad.length,
            own: { margin: th.shapeOwnMargin, framesRead: own.filter((c) => Number.isFinite(c)).length, framesRelaxed: relaxed },
          }
        : {}),
      worstRecall: round(Math.min(...frames.map((f) => f.edges.recall)), 4),
      worstPrecision: round(Math.min(...frames.map((f) => f.edges.precision)), 4),
      perFrame: frames.map((f, i) => ({
        frame: f.frame,
        correlation: round(f.correlation, 4),
        ...(own ? { own: Number.isFinite(own[i]!) ? round(own[i]!, 4) : null, bar: round(bars[i]!, 4) } : {}),
        recall: round(f.edges.recall, 4),
        precision: round(f.edges.precision, 4),
        f1: round(f.edges.f1, 4),
        ...(f.temporal ? { bestOffset: f.temporal.bestOffset, bestCorrelation: round(f.temporal.bestCorrelation, 4) } : {}),
        ...(f.strength ? { strengthRatio: round(f.strength.ratio, 4) } : {}),
        ...(f.bodies ? { bodies: f.bodies.count, bodiesKept: f.bodies.kept, bodiesWorstRecall: f.bodies.worstRecall === null ? null : round(f.bodies.worstRecall, 4) } : {}),
        ...(f.sky ? { skyShare: f.sky.share === null ? null : round(f.sky.share, 4) } : {}),
      })),
      ...(lowest
        ? {
            strength: {
              medianRatio: round(median(hard.map((f) => f.strength!.ratio)), 4),
              lowestRatio: round(lowest.strength!.ratio, 4),
              lowestFrame: lowest.frame,
            },
          }
        : {}),
      ...(bodied.length > 0
        ? {
            bodies: {
              minPx: bodied[0]!.bodies!.minPx,
              seen: bodiesSeen,
              kept: bodiesKept,
              ...(fewest ? { fewestKeptFrame: fewest.frame, fewestKeptOf: fewest.bodies!.count, fewestKept: fewest.bodies!.kept } : {}),
            },
          }
        : {}),
      ...(skyRead
        ? {
            sky: {
              lumaOver: th.shapeSkyLuma,
              overShare: th.shapeSkyShare,
              framesRead: skied.length,
              medianShare: skyWorst ? round(median(skyShares), 4) : null,
              worstShare: skyWorst ? round(skyWorst.sky!.share!, 4) : null,
              worstFrame: skyWorst ? skyWorst.frame : null,
              framesOver: skyOver.length,
            },
          }
        : {}),
      ...(read.length > 0
        ? {
            temporal: {
              radius,
              framesBestElsewhere: elsewhere.length,
              failedFramesReachingTheBarElsewhere: badReach.length,
              bestOffsets: offsets,
            },
          }
        : {}),
    },
  };
}
