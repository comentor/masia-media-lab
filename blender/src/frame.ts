/**
 * One preview frame, for an editor's Blender panel: the frame of a camera path at one second, rendered in the container at
 * preview quality (960x540 at most, 8 samples), its PNG and the seconds it took. The package declares this module in its
 * package.json (`mediaLab.viewer.frame`), so an editor finds it without naming the package.
 *
 * `frameReadiness` says first whether Docker and the image are there, and when not, exactly what is missing and the one
 * command that fixes it (the first render builds the image), so the panel never starts a 385 MB download on its own.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flightFrameAt, type FlightFrames } from '@masia-media-lab/spec';
import { dockerStatus, imageId, imageTag } from './docker.ts';
import { defaultPathFor, framesOfPathJson, render, RenderSetupError, SCENES, type SceneId } from './render.ts';

/** The preview's quality: what the panel asks for at most. */
export const PREVIEW = { width: 960, height: 540, samples: 8 } as const;

/** The command that builds the image and checks the whole chain once (one small frame of the film's flight). */
export const FIRST_RUN = 'corepack pnpm --filter @masia-media-lab/blender render -- --only 0 --size 320x180 --samples 4 --out out/blender-first-run';

export type FrameReadiness = { ok: true } | { ok: false; reason: string; run: string };

/** Whether a frame can be rendered now: Docker running Linux containers, and the image built. */
export function frameReadiness(): FrameReadiness {
  const d = dockerStatus();
  if (!d.ok) return { ok: false, reason: d.reason, run: `start Docker, then build the image once: ${FIRST_RUN}` };
  const tag = imageTag();
  if (!imageId(tag)) return { ok: false, reason: `The Blender image ${tag} is not built yet (the first build downloads Blender, about 385 MB).`, run: FIRST_RUN };
  return { ok: true };
}

export interface FrameRequest {
  /** A scene of SCENES (`island`). */
  scene: string;
  /** The camera path; null: the scene's own (the film's flight). */
  path: FlightFrames | null;
  /** The second of the path to render: the frame on screen then (clamped to the path). */
  atS: number;
  width?: number;
  height?: number;
  samples?: number;
}

export interface FrameResult {
  png: Uint8Array;
  /** Wall time of the whole render, container start included. */
  seconds: number;
  frame: number;
}

/** The index of the frame on screen at `atS` seconds of a path (the first before it starts, the last after it ends). */
export function frameIndexAt(path: FlightFrames, atS: number): number {
  const f = flightFrameAt(path, Number.isFinite(atS) ? atS : 0);
  return path.frames.indexOf(f);
}

export async function renderFrame(req: FrameRequest): Promise<FrameResult> {
  if (!Object.hasOwn(SCENES, req.scene)) throw new RenderSetupError(`unknown Blender scene ${req.scene}; known: ${Object.keys(SCENES).join(', ')}`);
  const scene = req.scene as SceneId;
  const w = Math.min(PREVIEW.width, Math.max(16, Math.round(req.width ?? PREVIEW.width)));
  const h = Math.min(PREVIEW.height, Math.max(16, Math.round(req.height ?? (w * 9) / 16)));
  const samples = Math.min(PREVIEW.samples, Math.max(1, Math.round(req.samples ?? PREVIEW.samples)));
  const dir = await mkdtemp(join(tmpdir(), 'mml-blender-frame-'));
  try {
    let pathFile = defaultPathFor(scene);
    if (req.path) {
      pathFile = join(dir, 'path.json');
      await writeFile(pathFile, JSON.stringify(req.path));
    }
    const path = req.path ?? framesOfPathJson(JSON.parse(await readFile(pathFile, 'utf8'))).path;
    const frame = frameIndexAt(path, req.atS);
    const t0 = performance.now();
    const r = await render({ scene, path: pathFile, out: join(dir, 'out'), only: [frame], size: { w, h }, samples, gpu: false, cpus: 4, memory: '6g', log: () => {} });
    const file = r.frames[0]?.file;
    if (!file) throw new Error('Blender wrote no frame');
    return { png: new Uint8Array(await readFile(file)), seconds: Math.round((performance.now() - t0) / 100) / 10, frame };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
