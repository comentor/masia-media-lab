/**
 * Browser entry of the control pack. It loads the bake's own page (`page.ts`) for its side effect, so beauty is drawn by
 * exactly the code the bake runs and comes out byte for byte the same; then it draws the three geometry passes from the same
 * objects and quantises them here, in the page, so only finished PNG samples cross back to node.
 *
 * Like the bake, nothing reads a clock or a random number: `frame(i)` is a pure function of `i`.
 */
import './page'; // installs window.__mml; the type-only import below is erased, so this line is what loads it
import type { FrameResult, PageInfo, PageInternals, RenderConfig } from './page';
import {
  DEPTH_CODE_NONE, ID_PALETTE, NORMAL_CODE_ZERO, encodeDepth, encodeNormalComponent, intrinsicsOf,
  type PackCameraFrame, type PackIntrinsics,
} from './pack';
import { K0_R } from './params';
import { makePasses, type Passes } from './passes';

interface Bake {
  init: (cfg: RenderConfig) => PageInfo;
  frame: (i: number) => FrameResult;
  internals: () => PageInternals;
}

const bake = (): Bake => (window as unknown as { __mml: Bake }).__mml;

export interface ControlInfo extends PageInfo {
  readonly intrinsics: PackIntrinsics;
  /** Which id every drawable of the scene was classified as; the manifest records it. */
  readonly classified: Readonly<Record<string, number>>;
  /** The Masia sphere: the analytic body the depth, normal and id tests are checked against. */
  readonly hero: { readonly center: readonly number[]; readonly radius: number };
}

export interface ControlFrame {
  /** The bake's own frame, as a data URL. */
  readonly beauty: string;
  /** Base64 of the PNG sample bytes of each pass: depth 16-bit grey, normals 16-bit RGB, ids one byte per pixel. */
  readonly depth: string;
  readonly normals: string;
  readonly ids: string;
  readonly camera: PackCameraFrame;
  /** Covered pixels whose id came back as something between two ids. Anything that blends makes this non-zero. */
  readonly idBlend: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly clockMs: number;
}

let passes: Passes;
let width = 0;
let height = 0;
let intrinsics: PackIntrinsics;
let depthBytes: Uint8Array;
let normalBytes: Uint8Array;
let idBytes: Uint8Array;

const B64_CHUNK = 0x8000;
function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += B64_CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + B64_CHUNK));
  return btoa(s);
}

const be = (bytes: Uint8Array, at: number, code: number): void => { bytes[at] = code >>> 8; bytes[at + 1] = code & 0xff; };

function init(cfg: RenderConfig): ControlInfo {
  const info = bake().init(cfg);
  const { renderer, scene, camera, city, path } = bake().internals();
  width = cfg.width;
  height = cfg.height;
  passes = makePasses(renderer, scene, camera, width, height);
  // The flight holds one lens for the whole move; `frame` re-checks that before it writes a frame's camera record.
  intrinsics = intrinsicsOf(width, height, path.cameraAt(0).fovDeg);
  depthBytes = new Uint8Array(width * height * 2);
  normalBytes = new Uint8Array(width * height * 6);
  idBytes = new Uint8Array(width * height);
  const maxId = Math.max(...Object.values(passes.classified));
  if (maxId >= ID_PALETTE.length) throw new Error(`control: id ${maxId} has no palette entry`);
  return { ...info, intrinsics, classified: passes.classified, hero: { center: [...city.hero.center], radius: K0_R } };
}

function frame(i: number): ControlFrame {
  // Beauty first and untouched: its data URL is taken before any render target is bound.
  const drawn = bake().frame(i);
  const { camera, path } = bake().internals();
  const cam = path.cameraAt(path.frameTime(i));
  if (cam.fovDeg !== intrinsics.fovYDeg) throw new Error(`control: frame ${i} wants ${cam.fovDeg} deg, the pack's intrinsics say ${intrinsics.fovYDeg}`);
  const bufs = passes.render();
  let idBlend = 0;

  // readPixels hands back the bottom row first; the pack is written top row first, like the beauty PNG.
  for (let y = 0; y < height; y += 1) {
    const src = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x += 1) {
      const s = src + x * 4;
      const p = y * width + x;
      // One coverage flag for all three passes: they draw the same objects with the same depth state, so they agree.
      const covered = (bufs.ids[s + 3] as number) > 0.5;
      be(depthBytes, p * 2, covered ? encodeDepth(bufs.depth[s] as number, cam.near, cam.far) : DEPTH_CODE_NONE);
      for (let c = 0; c < 3; c += 1) {
        // The pass writes the view-space normal itself; a pixel with no geometry carries the zero vector.
        be(normalBytes, p * 6 + c * 2, covered ? encodeNormalComponent(bufs.normals[s + c] as number) : NORMAL_CODE_ZERO);
      }
      // The pass writes the id as a whole number and nothing may average two of them: a blend between, say, home (7)
      // and sky (0) would round to a perfectly ordinary hoop (4), so the legend alone cannot tell. Count it here, at
      // the one place the raw value is still a float, and let the manifest carry the count.
      const rawId = bufs.ids[s] as number;
      if (covered && rawId !== Math.round(rawId)) idBlend += 1;
      idBytes[p] = covered ? Math.round(rawId) : 0;
    }
  }

  return {
    beauty: drawn.png,
    depth: base64(depthBytes),
    normals: base64(normalBytes),
    ids: base64(idBytes),
    camera: {
      frame: i, t: path.frameTime(i), near: cam.near, far: cam.far, distanceM: cam.distance,
      eye: cam.position, target: cam.target, up: cam.up,
      worldToCamera: [...camera.matrixWorldInverse.elements],
    },
    idBlend,
    drawCalls: drawn.drawCalls, triangles: drawn.triangles, clockMs: drawn.clockMs,
  };
}

(window as unknown as { __mmlControl: { init: typeof init; frame: typeof frame } }).__mmlControl = { init, frame };
