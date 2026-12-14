/**
 * Browser entry of the sphere's control pack. It loads the bake's own page (`page.ts`) for its side effect, so beauty is drawn by
 * exactly the code `pnpm render` runs and comes out byte for byte the same; then it draws the three geometry passes of the city's
 * `passes.ts` from the same objects (only the materials are swapped, and back) and quantises them with the city's `control-quant.ts`,
 * so depth, normals and ids mean here what they mean in the city's pack.
 *
 * Like the bake, nothing reads a clock or a random number: `frame(i)` draws layer second i / fps, a pure function of i.
 */
import './page'; // installs window.__sphere; the type-only import below is erased, so this line is what loads it
import type { InitConfig, PageInfo, PageInternals } from './page';
import type { RenderedFrame } from './frame';
import { intrinsicsOf, type PackIntrinsics } from '@masia-media-lab/city/pack';
import { base64, quantiser, type PackFrame, type PackPageInfo } from '@masia-media-lab/city/control-quant';
import { classify, makePasses, type Passes } from '@masia-media-lab/city/passes';
import { FILM_SCENES, type FilmSceneId, type SphereParams, type SphereParamsInput } from './params';
import { poseAt } from './pose';
import { SPHERE_ID_LEGEND, sphereIdTables } from './control-ids';

interface Bake {
  init: (cfg: InitConfig) => Promise<PageInfo>;
  frame: (t: number) => RenderedFrame & { randomReads: number };
  internals: () => PageInternals;
}

const bake = (): Bake => (window as unknown as { __sphere: Bake }).__sphere;

/** What the node side (`control.ts`) hands to `init`: the harness's seed and size, and the scene's own keys. */
export interface SphereControlConfig {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly scene: FilmSceneId;
  readonly fps: number;
  /** Knobs over the scene's (`--params`); the seed is the harness's `--seed`. */
  readonly params: SphereParamsInput;
  /** The skin image as a data URL, or null for the bare colour. */
  readonly skin: string | null;
  /** The frames the contact sheet shows. */
  readonly beats: readonly number[];
}

export type SphereControlInfo = PageInfo & PackPageInfo & {
  readonly scene: FilmSceneId;
  /** Content hash of the vertex buffers and every part's world matrix at layer second 0 (`rig.geometryHash()`). */
  readonly geometryHash: string;
  /** Every knob as drawn, defaults filled in. */
  readonly params: SphereParams;
};

let passes: Passes;
let fps = 30;
let intrinsics: PackIntrinsics;
let quantise: ReturnType<typeof quantiser>;

async function init(cfg: SphereControlConfig): Promise<SphereControlInfo> {
  const params: SphereParamsInput = { ...FILM_SCENES[cfg.scene].params, ...cfg.params, seed: cfg.seed };
  const info = await bake().init({ width: cfg.width, height: cfg.height, params, skin: cfg.skin });
  const { target, stage } = bake().internals();
  fps = cfg.fps;
  const scene = stage.rig.scene;
  passes = makePasses(target.renderer, scene, stage.rig.camera, cfg.width, cfg.height, classify(scene, sphereIdTables(stage.params.subject)));
  // The scene holds one lens; `frame` re-checks that before it writes a frame's camera record.
  intrinsics = intrinsicsOf(cfg.width, cfg.height, poseAt(stage.params, 0).camera.fovDeg);
  quantise = quantiser(cfg.width, cfg.height);
  const maxId = Math.max(...Object.values(passes.classified));
  if (maxId >= SPHERE_ID_LEGEND.length) throw new Error(`sphere control: id ${maxId} has no legend entry`);
  return {
    ...info,
    seed: cfg.seed,
    fps,
    frames: Math.round(FILM_SCENES[cfg.scene].durS * fps),
    intrinsics,
    classified: passes.classified,
    beats: cfg.beats.map((frameAt) => ({ frameAt })),
    scene: cfg.scene,
    // `init` drew layer second 0, so the rig holds that pose.
    geometryHash: stage.rig.geometryHash(),
    params: stage.params,
  };
}

function frame(i: number): PackFrame {
  const t = i / fps;
  // Beauty first and untouched: its data URL is taken before any render target is bound.
  const drawn = bake().frame(t);
  const { stage } = bake().internals();
  const cam = poseAt(stage.params, t).camera;
  if (cam.fovDeg !== intrinsics.fovYDeg) throw new Error(`sphere control: frame ${i} wants ${cam.fovDeg} deg, the pack's intrinsics say ${intrinsics.fovYDeg}`);
  const bufs = passes.render();
  const q = quantise(bufs, cam.near, cam.far);
  return {
    beauty: drawn.png,
    depth: base64(q.depth),
    normals: base64(q.normals),
    ids: base64(q.ids),
    camera: {
      frame: i, t, near: cam.near, far: cam.far, distanceM: cam.distance,
      eye: cam.position, target: cam.target, up: cam.up,
      worldToCamera: [...stage.rig.camera.matrixWorldInverse.elements],
    },
    idBlend: q.idBlend,
  };
}

(window as unknown as { __sphereControl: { init: typeof init; frame: typeof frame } }).__sphereControl = { init, frame };
