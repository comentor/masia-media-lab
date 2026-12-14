/**
 * The Blender panel's server side: one frame of a layer's Blender viewer (`layer.viewer`, kind `blender`) at the playhead.
 *
 * The playhead is scene time; the layer's own second (`atMs - startMs`) is the path second, so a path recorded in the explorer
 * plays from its start where the layer starts. The path is the viewer's `path` artifact (flight keys in the film world's frame,
 * sampled at 30 fps), or, without one, the Blender scene's own flight (the film's). Which package renders the scene is read
 * from the packages' declarations (`mediaLab.viewer` of kind `blender`, its `frame` module); a test hands in a renderer of its own.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RECORD_FPS, flightKeysFromSrc, sampleFlightKeys, type FilmSpec, type FlightFrames } from '@masia-media-lab/spec';
import { blenderScenes } from './viewers';

export type FrameReadiness = { ok: true } | { ok: false; reason: string; run: string };

export interface BlenderFrameRequest {
  scene: string;
  /** The camera path; null: the Blender scene's own. */
  path: FlightFrames | null;
  /** The path second to render. */
  atS: number;
  width: number;
  height: number;
  samples: number;
}

export interface BlenderFrameRenderer {
  /** Whether a frame can be rendered now; when not, what is missing and the command that fixes it. */
  readiness(scene: string): FrameReadiness | Promise<FrameReadiness>;
  render(req: BlenderFrameRequest): Promise<{ png: Uint8Array; seconds: number; frame: number }>;
}

/** The preview the panel asks for: 960x540, 8 samples. */
export const PANEL_FRAME = { width: 960, height: 540, samples: 8 } as const;

interface FrameModule {
  frameReadiness(): FrameReadiness;
  renderFrame(req: BlenderFrameRequest): Promise<{ png: Uint8Array; seconds: number; frame: number }>;
}

/** The renderer of whichever package declares the scene: its `frame` module, loaded on first use. */
export function declaredBlenderRenderer(repo?: string): BlenderFrameRenderer {
  const modules = new Map<string, Promise<FrameModule>>();
  const load = (scene: string): Promise<FrameModule> => {
    const found = blenderScenes(repo)[scene];
    if (!found) return Promise.reject(new Error(`No package renders the Blender scene "${scene}".`));
    const file = join(found.dir, found.frame);
    let m = modules.get(file);
    if (!m) {
      m = import(pathToFileURL(file).href) as Promise<FrameModule>;
      modules.set(file, m);
    }
    return m;
  };
  return {
    async readiness(scene) {
      return (await load(scene)).frameReadiness();
    },
    async render(req) {
      return (await load(req.scene)).renderFrame(req);
    },
  };
}

export type FramePlan =
  | { ok: true; scene: string; path: FlightFrames | null; atS: number; pathName: string }
  | { ok: false; status: number; error: string };

/** What to render for a layer at scene time `atMs`: the Blender scene, the path, the path second. Pure. */
export function planBlenderFrame(spec: FilmSpec, sceneId: string, layerId: string, atMs: number, scenes: readonly string[]): FramePlan {
  const scene = spec.scenes.find((s) => s.id === sceneId);
  const layer = scene?.layers.find((l) => l.id === layerId);
  if (!scene || !layer) return { ok: false, status: 404, error: `No layer ${sceneId}/${layerId}.` };
  const v = layer.viewer;
  if (v?.kind !== 'blender') return { ok: false, status: 400, error: `Layer ${sceneId}/${layerId} has no Blender viewer.` };
  if (!scenes.includes(v.scene)) return { ok: false, status: 400, error: `No package renders the Blender scene "${v.scene}" (declared: ${scenes.join(', ') || 'none'}).` };
  if (!Number.isFinite(atMs)) return { ok: false, status: 400, error: 'atMs must be a number: the playhead, scene time.' };
  const atS = Math.max(0, (atMs - layer.startMs) / 1000);
  if (v.path === undefined) return { ok: true, scene: v.scene, path: null, atS, pathName: `the ${v.scene} scene's own flight` };
  const art = (scene.artifacts ?? []).find((a) => a.id === v.path);
  let keys;
  try {
    keys = art ? flightKeysFromSrc(art.src) : null;
  } catch (err) {
    return { ok: false, status: 400, error: `The path ${v.path} is not flight keys: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!keys) return { ok: false, status: 400, error: `The path ${v.path} of layer ${layerId} is not flight keys kept in the film.` };
  const lens = keys.keys.find((k) => k.fovDeg !== undefined)?.fovDeg;
  if (lens === undefined) return { ok: false, status: 400, error: `The path ${v.path} names no lens: give its first key a fovDeg.` };
  return { ok: true, scene: v.scene, path: sampleFlightKeys(keys, RECORD_FPS, lens), atS, pathName: v.path };
}
