import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  DEPTH_CODE_NONE, NORMAL_CODE_ZERO, PACK_VERSION, decodeDepth, decodeNormalComponent, depthRelativeStep, intrinsicsOf, unproject,
  type PackCameraFrame, type PackIntrinsics,
} from "@masia-media-lab/city/pack";
import { decodePng } from "@masia-media-lab/city/png";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ID, ID_LEGEND, ID_OF_OBJECT, LAND_IDS, cellIds, triangleId } from "../src/classes.ts";
import { FOV_DEG, islandFlight } from "../src/flight.ts";
import { hashGridBytes } from "../src/grid.ts";
import { writeHeights } from "../viewer/mesh.ts";
import { SKY } from "../viewer/miniature.ts";
import { islandScene } from "../viewer/stage-scene.ts";
import { WATER_M } from "../src/world.ts";
import { controlReady, whyNoControl } from "../../city/test/control-env.ts";
import { demoWorld, groundOf } from "./fixture.ts";

/**
 * The pixels half of the island's control pack: a real run of the shipped command, in a real browser, judged against the
 * terrain it came from. The README's claims about the pack are asserted here as bounds, not as the figures of one run. When
 * no Chromium starts the file skips, unless MML_REQUIRE_RENDER is set (CI sets it), in which case it fails: see
 * ../../city/test/control-env.ts, which the city's pack tests use too.
 *
 * Four beats of the flight, at 640x360 to keep it quick: the approach (sea, sky, the first of the shore), a forest beat, the
 * seam, and the summit, where the ground is bare.
 */
const ready = controlReady(await whyNoControl());
const root = resolve(import.meta.dirname, "..");
const FRAMES = [18, 216, 346, 490];
/** The second run draws fewer frames: a frame must not depend on which others were drawn with it. */
const SUBSET = [18, 346];
const WIDTH = 640;
const HEIGHT = 360;
const WELD = "weld";

// Bounds, not the figures of one run: each is several times what a run measured (see the README for the figures) and far below
// what a wrong normal, a wrong id or a sea at the wrong height would show.
/** the sea is a plane, its normal straight up; measured: a few thousandths of a degree */
const MEDIAN_SEA_NORMAL_DEG = 0.5;
/** the land's stored normal against the mesh's own shading normal at the pixel's ground point; measured median 0.02, worst frame 0.07 */
const MEDIAN_LAND_NORMAL_DEG = 0.2;
/** ... and its 99th percentile; measured at most 0.11 */
const P99_LAND_NORMAL_DEG = 1;
/** a beat shows what it is named for with at least this many pixels; measured: at least 70,000 */
const MIN_BEAT_PIXELS = 500;
/** the approach beat: the one that has the sea in it for certain */
const SEA_BEAT = 18;
/** a median of the sea's normals over fewer pixels than this is not a claim worth making */
const MIN_SEA_PIXELS = 200;
/** land pixels whose id differs from the triangle under them; measured at most 0.0001 */
const MAX_WRONG_ID_FRACTION = 0.001;

/**
 * The sky: a pixel the ids call sky is at least this bright in the beauty frame. Measured: 177 under `SKY`, against 17 when the
 * flight was drawn on the viewer's dark ground, and the shape gate's own sky diagnostic calls a pixel lit above 30. The first
 * half of the film's pull-back (frames 598..718) looks above the horizon, so a dark ground there is a black band over a quarter
 * of every pack frame, and a model handed the first frame drags it through the whole clip.
 */
const MIN_SKY_LUMA = 96;
/** A frame with less sky than this is not evidence either way; at least one of the beats must have more. */
const MIN_SKY_SHARE = 0.05;

/** One run of the command, browser and all, takes seconds; a run stuck for longer than this is a failure, not a wait. */
const RUN_TIMEOUT_MS = 180_000;

const work = mkdtempSync(join(tmpdir(), "mml-island-control-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const pad = (i: number): string => `f${String(i).padStart(4, "0")}.png`;
const frameFile = (dir: string, kind: string, i: number): Uint8Array => readFileSync(join(dir, kind, pad(i)));

function control(out: string, frames: readonly number[], extra: readonly string[] = []): void {
  execFileSync(
    process.execPath,
    ["--experimental-strip-types", "src/control.ts", "--out", out, "--only", frames.join(","), "--width", String(WIDTH), "--height", String(HEIGHT), ...extra],
    { cwd: root, stdio: "pipe", timeout: RUN_TIMEOUT_MS },
  );
}

interface Manifest {
  pack: string;
  version: number;
  seed: number;
  weld: string;
  heightsHash: string;
  gl: string;
  fps: number;
  flightFrames: number;
  frames: { first: number; last: number; count: number; written: number[] };
  size: { width: number; height: number };
  encodings: {
    ids: {
      legend: { id: number; name: string; color: string; what: string }[];
      classified: Record<string, number>;
      blendedPixels: number;
    };
  };
  world: { w: number; h: number; cellM: number; landCells: number };
  flight: { seconds: number; fps: number; clearanceFloorM: number; beats: { id: string; frameAt: number }[] };
  files: { path: string; bytes: number; sha256: string }[];
  contentHash: string;
}

interface Pack {
  readonly dir: string;
  readonly manifest: Manifest;
  readonly camera: { fps: number; intrinsics: PackIntrinsics; frames: PackCameraFrame[] };
}

const read = (dir: string): Pack => ({
  dir,
  manifest: JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")),
  camera: JSON.parse(readFileSync(join(dir, "camera.json"), "utf8")),
});

// -- what the pack should be, worked out here from the world and the route, in node ----------------------------------------

const world = demoWorld();
const ground = groundOf(world, WELD);
const flight = islandFlight(ground);
const cells = cellIds(world, WELD);
const CELL_M = world.opts.cellM;

type V3 = readonly [number, number, number];

/** A view-space point back into the world, through the rigid world-to-camera matrix of the frame (column-major). */
function toWorld(m: readonly number[], p: V3): V3 {
  const q = [p[0] - m[12]!, p[1] - m[13]!, p[2] - m[14]!];
  return [0, 1, 2].map((c) => m[c * 4]! * q[0]! + m[c * 4 + 1]! * q[1]! + m[c * 4 + 2]! * q[2]!) as unknown as V3;
}
/** A view-space direction into the world: the rotation alone. */
const dirToWorld = (m: readonly number[], n: V3): V3 =>
  [0, 1, 2].map((c) => m[c * 4]! * n[0] + m[c * 4 + 1]! * n[1] + m[c * 4 + 2]! * n[2]) as unknown as V3;

const unit = (v: V3): V3 => {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const angleDeg = (a: V3, b: V3): number => (Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;

/** The vertex normals the mesh is shaded with, as the viewer's `writeHeights` makes them (x east, y up, z south). */
const vertexNormals = (() => {
  const { w, h } = world.opts;
  const positions = new Float32Array(3 * w * h);
  const normals = new Float32Array(3 * w * h);
  writeHeights(positions, normals, ground.height, { w, h, cellM: CELL_M });
  return normals;
})();

/**
 * The terrain triangle a ground point is in, as the mesh cuts it (each quad along the diagonal from its north-east corner to
 * its south-west one): its id, from the grid's cell ids by the rule the mesh uses, and its face normal.
 */
function triangleAt(x: number, z: number): { id: number; normal: V3 } {
  const fx = Math.min(world.opts.w - 1 - 1e-9, Math.max(0, x / CELL_M + (world.opts.w - 1) / 2));
  const fy = Math.min(world.opts.h - 1 - 1e-9, Math.max(0, z / CELL_M + (world.opts.h - 1) / 2));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const u = fx - x0;
  const v = fy - y0;
  const { w } = world.opts;
  const at = (xx: number, yy: number) => yy * w + xx;
  const a = at(x0, y0);
  const b = a + 1;
  const c = a + w;
  const d = c + 1;
  const hgt = ground.height;
  if (u + v <= 1) {
    return { id: triangleId(cells[a]!, cells[c]!, cells[b]!), normal: unit([-(hgt[b]! - hgt[a]!) / CELL_M, 1, -(hgt[c]! - hgt[a]!) / CELL_M]) };
  }
  return { id: triangleId(cells[b]!, cells[c]!, cells[d]!), normal: unit([(hgt[c]! - hgt[d]!) / CELL_M, 1, (hgt[b]! - hgt[d]!) / CELL_M]) };
}

/**
 * The normal the mesh is shaded with at a ground point: the vertex normals of the triangle's three corners, blended by where
 * the point sits in it (what the rasteriser interpolates), and made unit again. World axes, as `writeHeights` makes them.
 */
function shadingNormalAt(x: number, z: number): V3 {
  const { w, h } = world.opts;
  const fx = Math.min(w - 1 - 1e-9, Math.max(0, x / CELL_M + (w - 1) / 2));
  const fy = Math.min(h - 1 - 1e-9, Math.max(0, z / CELL_M + (h - 1) / 2));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const u = fx - x0;
  const v = fy - y0;
  const a = y0 * w + x0;
  const [i, j, k, wi, wj, wk] =
    u + v <= 1 ? [a, a + 1, a + w, 1 - u - v, u, v] : [a + 1, a + w, a + w + 1, 1 - v, 1 - u, u + v - 1];
  const n = [0, 1, 2].map((c) => wi! * vertexNormals[3 * i! + c]! + wj! * vertexNormals[3 * j! + c]! + wk! * vertexNormals[3 * k! + c]!);
  return unit(n as unknown as V3);
}

/** One frame's signals, decoded out of the files the run wrote, with every pixel put back into the world. */
function signals(pack: Pack, i: number) {
  const depth = decodePng(frameFile(pack.dir, "depth", i));
  const normals = decodePng(frameFile(pack.dir, "normals", i));
  const ids = decodePng(frameFile(pack.dir, "ids", i));
  const cam = pack.camera.frames.find((f) => f.frame === i);
  if (!cam) throw new Error(`camera.json has no frame ${i}`);
  const intr = pack.camera.intrinsics;
  return {
    depth, normals, ids, cam, intr,
    width: ids.width,
    height: ids.height,
    idAt: (p: number): number => ids.samples[p] as number,
    zAt: (p: number): number => decodeDepth(depth.samples[p] as number, cam.near, cam.far),
    nAt: (p: number): V3 => [0, 1, 2].map((c) => decodeNormalComponent(normals.samples[p * 3 + c] as number)) as unknown as V3,
    /** where the pixel's own depth puts it, in the world, metres */
    worldAt(p: number): V3 {
      const x = p % ids.width;
      const y = Math.floor(p / ids.width);
      return toWorld(cam.worldToCamera, unproject(intr, x, y, decodeDepth(depth.samples[p] as number, cam.near, cam.far)));
    },
  };
}

/** The beauty frame's pixels, as luma per pixel, in the same order as the ids. */
function beautyLuma(pack: Pack, i: number): Float64Array {
  const img = decodePng(frameFile(pack.dir, "beauty", i));
  const out = new Float64Array(img.width * img.height);
  const c = img.channels;
  for (let p = 0; p < out.length; p += 1) {
    const r = img.samples[p * c] as number;
    const g = c >= 3 ? (img.samples[p * c + 1] as number) : r;
    const b = c >= 3 ? (img.samples[p * c + 2] as number) : r;
    out[p] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  return out;
}

let packA: Pack;
let packB: Pack;
// The two runs happen here, not as the file loads: a run that hangs fails this hook at its timeout, with the other tests of
// the file reported as not run, instead of hanging the collection of the file.
beforeAll(() => {
  if (!ready) return;
  control(join(work, "a"), FRAMES, ["--contact", join(work, "contact.jpg")]);
  control(join(work, "b"), SUBSET);
  packA = read(join(work, "a"));
  packB = read(join(work, "b"));
}, 2 * RUN_TIMEOUT_MS + 30_000);

describe.skipIf(!ready)("the control pack is the same pack twice", () => {
  it("a second run writes the same bytes for the frames it shares, and the manifest says so", () => {
    for (const pack of [packA, packB]) {
      for (const f of pack.manifest.files) {
        const bytes = readFileSync(join(pack.dir, f.path));
        expect(bytes.length, f.path).toBe(f.bytes);
        expect(sha(bytes), f.path).toBe(f.sha256);
      }
    }
    const inA = new Map(packA.manifest.files.map((f) => [f.path, f.sha256]));
    const shared = packB.manifest.files.filter((f) => f.path !== "camera.json");
    expect(shared).toHaveLength(SUBSET.length * 4);
    for (const f of shared) expect(inA.get(f.path), f.path).toBe(f.sha256);
    // ... and the camera file agrees for the same frames, bit for bit
    for (const c of packB.camera.frames) expect(packA.camera.frames.find((a) => a.frame === c.frame)).toEqual(c);
    // the manifest covers the whole pack, not a sample of it
    expect(packA.manifest.files.map((f) => f.path).sort()).toEqual(
      ["camera.json", ...FRAMES.flatMap((i) => ["beauty", "depth", "ids", "normals"].map((k) => `${k}/${pad(i)}`))].sort(),
    );
    expect(packA.manifest.contentHash).not.toBe(packB.manifest.contentHash);
  });

  it("names the world it flew, and that is the world this test builds", () => {
    for (const pack of [packA, packB]) {
      const m = pack.manifest;
      expect(m.pack).toBe("island-control-pack");
      expect(m.version).toBe(PACK_VERSION);
      expect(m.seed).toBe(1);
      expect(m.weld).toBe(WELD);
      expect(m.heightsHash).toBe(createHash("sha256").update(hashGridBytes(world.height[WELD])).digest("hex").slice(0, 16));
      expect(m.size).toEqual({ width: WIDTH, height: HEIGHT });
      expect(m.world).toMatchObject({ w: world.opts.w, h: world.opts.h, cellM: CELL_M });
      expect(m.fps).toBe(flight.spec.fps);
      expect(m.flightFrames).toBe(flight.frames);
      expect(m.flight.beats.map((b) => [b.id, b.frameAt])).toEqual(flight.beats.map((b) => [b.id, b.frameAt]));
    }
    expect(packA.manifest.frames).toEqual({ first: FRAMES[0], last: FRAMES[FRAMES.length - 1], count: FRAMES.length, written: FRAMES });
  });

  it("writes the contact sheet it was asked for", () => {
    const file = join(work, "contact.jpg");
    const bytes = readFileSync(file);
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect(statSync(file).size).toBeGreaterThan(20_000);
    expect(statSync(file).size).toBeLessThan(2_000_000);
  });
});

describe.skipIf(!ready)("the camera", () => {
  it.each(FRAMES)("frame %i: camera.json is the route's camera at that instant", (i) => {
    const cam = packA.camera.frames.find((f) => f.frame === i)!;
    const want = flight.cameraAt(flight.frameTime(i));
    expect(cam.t).toBeCloseTo(i / flight.spec.fps, 9);
    for (const k of [0, 1, 2]) {
      expect(cam.eye[k]).toBeCloseTo(want.position[k]!, 2);
      expect(cam.target[k]).toBeCloseTo(want.target[k]!, 2);
      expect(cam.up[k]).toBeCloseTo(want.up[k]!, 6);
    }
    expect(cam.near).toBeCloseTo(want.near, 6);
    expect(cam.far).toBeCloseTo(want.far, 3);
    expect(cam.distanceM).toBeCloseTo(want.distance, 2);
    expect(packA.camera.intrinsics).toEqual(intrinsicsOf(WIDTH, HEIGHT, FOV_DEG));
  });

  it.each(FRAMES)("frame %i: world-to-camera puts the eye at the origin and the target straight ahead", (i) => {
    const cam = packA.camera.frames.find((f) => f.frame === i)!;
    const m = cam.worldToCamera;
    const apply = (p: V3): V3 => [0, 1, 2].map((r) => m[r]! * p[0] + m[4 + r]! * p[1] + m[8 + r]! * p[2] + m[12 + r]!) as unknown as V3;
    const eye = apply(cam.eye);
    const target = apply(cam.target);
    expect(Math.hypot(...eye)).toBeLessThan(0.01);
    expect(Math.hypot(target[0], target[1])).toBeLessThan(0.01);
    expect(target[2]).toBeCloseTo(-cam.distanceM, 2);
    // rigid: the rotation's columns are unit and square to each other
    for (const c of [0, 1, 2]) expect(Math.hypot(m[c * 4]!, m[c * 4 + 1]!, m[c * 4 + 2]!)).toBeCloseTo(1, 9);
  });
});

describe.skipIf(!ready)("depth is metres on the ground", () => {
  it.each(FRAMES)("frame %i: a pixel unprojected with its own depth lands on the terrain, or on the sea", (i) => {
    const s = signals(packA, i);
    const step = depthRelativeStep(s.cam.near, s.cam.far);
    let land = 0;
    let sea = 0;
    let worst = 0;
    for (let p = 0; p < s.width * s.height; p += 1) {
      const id = s.idAt(p);
      if (id === ID.sky) continue;
      const [x, y, z] = s.worldAt(p);
      // Two depth codes along the ray, plus half a metre for float32 vertices and the derivative that draws the edge of a triangle.
      const allowed = 2 * step * s.zAt(p) * 1.5 + 0.5;
      const surface = id === ID.sea ? WATER_M : flight.groundAt(x, z);
      const err = Math.abs(y - surface);
      worst = Math.max(worst, err / allowed);
      if (id === ID.sea) sea += 1;
      else land += 1;
    }
    expect(land + sea).toBeGreaterThan(1000);
    expect(worst).toBeLessThan(1);
  });

  it.each(FRAMES)("frame %i: every pixel with an id has a depth and a normal, and the sky has neither", (i) => {
    const s = signals(packA, i);
    let sky = 0;
    for (let p = 0; p < s.width * s.height; p += 1) {
      if (s.idAt(p) === ID.sky) {
        sky += 1;
        expect(s.depth.samples[p]).toBe(DEPTH_CODE_NONE);
        for (let c = 0; c < 3; c += 1) expect(s.normals.samples[p * 3 + c]).toBe(NORMAL_CODE_ZERO);
      } else {
        expect(s.depth.samples[p]).not.toBe(DEPTH_CODE_NONE);
        expect(s.zAt(p)).toBeGreaterThanOrEqual(s.cam.near);
        expect(s.zAt(p)).toBeLessThanOrEqual(s.cam.far);
      }
    }
    expect(sky).toBeGreaterThan(0);
  });
});

describe.skipIf(!ready)("normals", () => {
  it.each(FRAMES)("frame %i: every normal with geometry behind it is a unit vector", (i) => {
    const s = signals(packA, i);
    let worst = 0;
    let n = 0;
    for (let p = 0; p < s.width * s.height; p += 1) {
      if (s.idAt(p) === ID.sky) continue;
      worst = Math.max(worst, Math.abs(Math.hypot(...s.nAt(p)) - 1));
      n += 1;
    }
    expect(n).toBeGreaterThan(1000);
    expect(worst).toBeLessThan(3 / (NORMAL_CODE_ZERO - 1));
  });

  it.for(FRAMES)("frame %i: the sea's normal, put back in the world, points straight up", (i, { skip }) => {
    const s = signals(packA, i);
    const errs: number[] = [];
    for (let p = 0; p < s.width * s.height; p += 1) {
      if (s.idAt(p) !== ID.sea) continue;
      errs.push(angleDeg(unit(dirToWorld(s.cam.worldToCamera, s.nAt(p))), [0, 1, 0]));
    }
    // The sea is a plane, so every pixel of it has the one normal; any single pixel's can be off by the depth code it was
    // derived from, so the claim is about the middle of them. A beat with next to no sea in it (the summit) says nothing about
    // it, and is reported as skipped, not as passed; the approach beat is the one that must have it.
    if (i === SEA_BEAT) expect(errs.length).toBeGreaterThan(MIN_BEAT_PIXELS);
    if (errs.length < MIN_SEA_PIXELS) skip(`only ${errs.length} sea pixels in frame ${i}`);
    errs.sort((a, b) => a - b);
    expect(errs[Math.floor(errs.length / 2)]!).toBeLessThan(MEDIAN_SEA_NORMAL_DEG);
  });

  it.each(FRAMES)("frame %i: over the land the normal is the shading normal of the mesh: the vertex normals, interpolated", (i) => {
    const s = signals(packA, i);
    const errs: number[] = [];
    for (let p = 0; p < s.width * s.height; p += 1) {
      const id = s.idAt(p);
      if (id === ID.sky || id === ID.sea) continue;
      const [x, , z] = s.worldAt(p);
      errs.push(angleDeg(unit(dirToWorld(s.cam.worldToCamera, s.nAt(p))), shadingNormalAt(x, z)));
    }
    expect(errs.length).toBeGreaterThan(1000);
    errs.sort((a, b) => a - b);
    expect(errs[Math.floor(errs.length / 2)]!).toBeLessThan(MEDIAN_LAND_NORMAL_DEG);
    expect(errs[Math.floor(errs.length * 0.99)]!).toBeLessThan(P99_LAND_NORMAL_DEG);
  });

  it("the shading normal is smooth where the face normal is not: the pack does not carry the faceted one", () => {
    // Guards the claim the manifest makes about the normals: at the same pixels the face normal of the triangle is far from
    // the stored one, so the two cannot be confused with each other.
    const s = signals(packA, 216);
    const errs: number[] = [];
    for (let p = 0; p < s.width * s.height; p += 1) {
      const id = s.idAt(p);
      if (id === ID.sky || id === ID.sea) continue;
      const [x, , z] = s.worldAt(p);
      errs.push(angleDeg(unit(dirToWorld(s.cam.worldToCamera, s.nAt(p))), triangleAt(x, z).normal));
    }
    errs.sort((a, b) => a - b);
    expect(errs[Math.floor(errs.length / 2)]!).toBeGreaterThan(2);
  });
});

describe.skipIf(!ready)("ids", () => {
  it.each(FRAMES)("frame %i: every pixel is exactly one legend value, and nothing between two", (i) => {
    const s = signals(packA, i);
    expect(s.ids.depth).toBe(8);
    expect(s.ids.palette).toHaveLength(ID_LEGEND.length);
    const seen = new Set<number>();
    for (let p = 0; p < s.width * s.height; p += 1) seen.add(s.idAt(p));
    for (const id of seen) expect(ID_LEGEND[id], `id ${id}`).toBeDefined();
    // The pack counts, in the page and before any rounding, every covered pixel whose id came back between two ids.
    expect(packA.manifest.encodings.ids.blendedPixels).toBe(0);
    expect(packB.manifest.encodings.ids.blendedPixels).toBe(0);
  });

  it("the legend and the object table in the manifest are the ones the code has", () => {
    const { legend, classified } = packA.manifest.encodings.ids;
    expect(legend.map((e) => [e.id, e.name])).toEqual(ID_LEGEND.map((e) => [e.id, e.name]));
    expect(legend.map((e) => e.color)).toEqual(ID_LEGEND.map((e) => `#${e.color.toString(16).padStart(6, "0")}`));
    expect(classified).toEqual(ID_OF_OBJECT);
    expect(legend[0]!.name).toBe("sky");
  });

  it("each beat shows what it is named for", () => {
    const count = (i: number): Map<number, number> => {
      const s = signals(packA, i);
      const out = new Map<number, number>();
      for (let p = 0; p < s.width * s.height; p += 1) out.set(s.idAt(p), (out.get(s.idAt(p)) ?? 0) + 1);
      return out;
    };
    const approach = count(18);
    const forest = count(216);
    const seam = count(346);
    const summit = count(490);
    expect(approach.get(ID.sky)).toBeGreaterThan(0);
    expect(approach.get(ID.sea)).toBeGreaterThan(MIN_BEAT_PIXELS);
    expect((forest.get(ID.broadleaf) ?? 0) + (forest.get(ID.mixed) ?? 0) + (forest.get(ID.conifer) ?? 0)).toBeGreaterThan(MIN_BEAT_PIXELS);
    expect(seam.get(ID.seam)).toBeGreaterThan(MIN_BEAT_PIXELS);
    expect(summit.get(ID.bare)).toBeGreaterThan(MIN_BEAT_PIXELS);
  });

  it.each(FRAMES)("frame %i: a land pixel carries the id of the terrain triangle it sits on", (i) => {
    const s = signals(packA, i);
    let n = 0;
    let wrong = 0;
    for (let p = 0; p < s.width * s.height; p += 1) {
      const id = s.idAt(p);
      if (id === ID.sky || id === ID.sea) continue;
      expect(LAND_IDS).toContain(id);
      const [x, , z] = s.worldAt(p);
      n += 1;
      if (triangleAt(x, z).id !== id) wrong += 1;
    }
    expect(n).toBeGreaterThan(1000);
    // Not zero: a pixel on the very edge of a triangle can be unprojected across it by the depth's own step.
    expect(wrong / n).toBeLessThan(MAX_WRONG_ID_FRACTION);
  });
});

describe("the sky the flight is flown under", () => {
  it("the scene the pack and the film layer are drawn from paints its background and its fog with SKY", () => {
    const { scene } = islandScene(1, WELD);
    expect(scene.background).toBeDefined();
    expect((scene.background as { getHex(): number }).getHex()).toBe(SKY);
    expect(scene.fog).toBeDefined();
    expect(scene.fog!.color.getHex()).toBe(SKY);
  });

  it("SKY is a lit sky, not a dark room", () => {
    const luma = 0.299 * ((SKY >> 16) & 0xff) + 0.587 * ((SKY >> 8) & 0xff) + 0.114 * (SKY & 0xff);
    expect(luma).toBeGreaterThan(MIN_SKY_LUMA);
  });
});

describe.skipIf(!ready)("beauty: nothing solid is still something", () => {
  it.each(FRAMES)("frame %i: every pixel the ids call sky is lit, so no band of ground stands over the frame", (i) => {
    const s = signals(packA, i);
    const luma = beautyLuma(packA, i);
    let sky = 0;
    let darkest = Number.POSITIVE_INFINITY;
    for (let p = 0; p < s.width * s.height; p += 1) {
      if (s.idAt(p) !== ID.sky) continue;
      sky += 1;
      darkest = Math.min(darkest, luma[p]!);
    }
    if (sky === 0) return;
    expect(darkest).toBeGreaterThanOrEqual(MIN_SKY_LUMA);
  });

  it("at least one beat is flown with a sky worth judging", () => {
    const shares = FRAMES.map((i) => {
      const s = signals(packA, i);
      let sky = 0;
      for (let p = 0; p < s.width * s.height; p += 1) if (s.idAt(p) === ID.sky) sky += 1;
      return sky / (s.width * s.height);
    });
    expect(Math.max(...shares)).toBeGreaterThan(MIN_SKY_SHARE);
  });
});
