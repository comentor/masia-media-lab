/**
 * Browser entry of the control pack. It loads the bake's own page (`page.ts`) for its side effect, so beauty is drawn by
 * exactly the code the bake runs and comes out byte for byte the same; then it draws the three geometry passes from the same
 * objects and quantises them here, in the page, so only finished PNG samples cross back to node.
 *
 * Like the bake, nothing reads a clock or a random number: `frame(i)` is a pure function of `i`.
 */
import './page'; // installs window.__mml; the type-only import below is erased, so this line is what loads it
import type { FrameResult, PageInfo, PageInternals, RenderConfig } from './page';
import { ID_PALETTE, intrinsicsOf, type PackIntrinsics } from './pack';
import { base64, quantiser, type PackFrame, type PackPageInfo } from './control-quant';
import { K0_R } from './params';
import { makePasses, type Passes } from './passes';

interface Bake {
  init: (cfg: RenderConfig) => PageInfo;
  frame: (i: number) => FrameResult;
  internals: () => PageInternals;
}

const bake = (): Bake => (window as unknown as { __mml: Bake }).__mml;

export type ControlInfo = PageInfo & PackPageInfo & {
  /** The Masia sphere: the analytic body the depth, normal and id tests are checked against. */
  readonly hero: { readonly center: readonly number[]; readonly radius: number };
};

/** The bake's own frame (`beauty`) and the three passes, as the harness reads them. */
export interface ControlFrame extends PackFrame {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly clockMs: number;
}

let passes: Passes;
let width = 0;
let height = 0;
let intrinsics: PackIntrinsics;
let quantise: ReturnType<typeof quantiser>;

function init(cfg: RenderConfig): ControlInfo {
  const info = bake().init(cfg);
  const { renderer, scene, camera, city, path } = bake().internals();
  width = cfg.width;
  height = cfg.height;
  passes = makePasses(renderer, scene, camera, width, height);
  // The flight holds one lens for the whole move; `frame` re-checks that before it writes a frame's camera record.
  intrinsics = intrinsicsOf(width, height, path.cameraAt(0).fovDeg);
  quantise = quantiser(width, height);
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
  const q = quantise(bufs, cam.near, cam.far);

  return {
    beauty: drawn.png,
    depth: base64(q.depth),
    normals: base64(q.normals),
    ids: base64(q.ids),
    camera: {
      frame: i, t: path.frameTime(i), near: cam.near, far: cam.far, distanceM: cam.distance,
      eye: cam.position, target: cam.target, up: cam.up,
      worldToCamera: [...camera.matrixWorldInverse.elements],
    },
    idBlend: q.idBlend,
    drawCalls: drawn.drawCalls, triangles: drawn.triangles, clockMs: drawn.clockMs,
  };
}

(window as unknown as { __mmlControl: { init: typeof init; frame: typeof frame } }).__mmlControl = { init, frame };
