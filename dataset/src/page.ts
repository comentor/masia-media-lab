/**
 * Browser entry of the generator: one world per page, drawn from cameras the node side planned.
 *
 * Nothing here is a second scene builder. The city is `buildCity` + `buildScene` on a renderer made by the bake's
 * `frameTarget`, with the three geometry passes of `makePasses`; the island is the island control pack's own stage
 * (`islandStage`, `drawIsland`). What this page adds is only that the camera comes from the clip's path instead of a
 * flight. Like the bake, nothing reads a clock or a random number: a frame is a function of the world's seed, its camera
 * and its time.
 */
import { buildCity } from '@masia-media-lab/city/city';
import { frameTarget, glRendererName } from '@masia-media-lab/city/frame';
import { makePasses } from '@masia-media-lab/city/passes';
import { buildScene } from '@masia-media-lab/city/scene';
import { base64, quantiser } from '@masia-media-lab/city/control-quant';
import { drawIsland, islandStage } from '@masia-media-lab/island/control-page';
import type { WorldName } from './format.ts';
import type { ClipCamera } from './path.ts';

export interface PageConfig {
  readonly world: WorldName;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
}

export interface PageInfo {
  /** The world's content hash as the page computed it: the city's geometry hash, the island's heights hash. */
  readonly identity: string;
  readonly gl: string;
  readonly triangles: number;
  /** The id every drawable was classified as, by object name. */
  readonly classified: Readonly<Record<string, number>>;
}

export interface PageFrame {
  /** The clean frame as a PNG data URL. */
  readonly frame: string;
  /** Base64 of the PNG sample bytes: depth 16-bit grey, normals 16-bit RGB, masks one byte per pixel. */
  readonly depth: string;
  readonly normals: string;
  readonly masks: string;
  /** World to view, column-major, as three.js drew the frame. */
  readonly worldToCamera: readonly number[];
  /** Covered pixels whose id came back between two ids; 0 is the claim. */
  readonly idBlend: number;
}

type Draw = (i: number, t: number, cam: ClipCamera) => PageFrame;
let draw: Draw | null = null;

function init(cfg: PageConfig): PageInfo {
  const { width, height } = cfg;
  if (cfg.world === 'city') {
    const target = frameTarget(document.getElementById('c') as HTMLCanvasElement, width, height);
    const city = buildCity(cfg.seed);
    const view = buildScene(city);
    const passes = makePasses(target.renderer, view.scene, view.camera, width, height);
    const quantise = quantiser(width, height);
    draw = (_i, t, cam) => {
      view.camera.aspect = width / height;
      view.update({ ...cam, rung: 0 }, t);
      target.renderer.render(view.scene, view.camera);
      const frame = target.renderer.domElement.toDataURL('image/png');
      const q = quantise(passes.render(), cam.near, cam.far);
      return {
        frame, depth: base64(q.depth), normals: base64(q.normals), masks: base64(q.ids),
        worldToCamera: [...view.camera.matrixWorldInverse.elements], idBlend: q.idBlend,
      };
    };
    return { identity: city.hash, gl: glRendererName(target.renderer), triangles: view.stats.triangles, classified: passes.classified };
  }
  const stage = islandStage({ seed: cfg.seed, width, height, weld: 'weld' });
  draw = (i, t, cam) => {
    const f = drawIsland(stage, i, t, cam);
    return { frame: f.beauty, depth: f.depth, normals: f.normals, masks: f.ids, worldToCamera: f.camera.worldToCamera, idBlend: f.idBlend };
  };
  return { identity: stage.info.heightsHash, gl: stage.info.gl, triangles: stage.info.triangles, classified: stage.info.classified };
}

function frame(i: number, t: number, cam: ClipCamera): PageFrame {
  if (!draw) throw new Error('dataset page: frame() before init()');
  return draw(i, t, cam);
}

(window as unknown as { __mmlDataset: { init: typeof init; frame: typeof frame } }).__mmlDataset = { init, frame };
