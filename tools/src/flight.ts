/**
 * The camera path of a 3D engine layer (`island`, `city`): read it as keys, edit the keys, give the engine its own flight back,
 * and render one scene to look at the result.
 *
 * The tools know no engine. What a layer flies without a path of its own, and how close a path comes to the ground, are the
 * engine's to say: a process that edits films registers a `FlightWorld` per engine (the editor does) and, to render, a
 * `SceneRenderer`. Without them the tools still read a path the film carries and take it away, but refuse to write keys they
 * cannot check, and refuse to render.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  EaseSchema,
  FlightKeySchema,
  FlightKeysSchema,
  flightPathSet,
  flightSeconds,
  isFlightLayer,
  layerFlightPath,
  sceneRenderAdd,
  sha256Hex,
  stableJson,
  type FilmSpec,
  type FlightKey,
  type FlightKeys,
  type FlightScene,
  type Layer,
  type Scene,
} from '@masia-media-lab/spec';
import { refuseWith, runPreviewed, writeAnswer } from './common.ts';
import { Refusal, defineTool, expectedDraftVersionArg, type ToolResult } from './define.ts';

type Vec3 = readonly [number, number, number];
type Params = Readonly<Record<string, unknown>>;

/** The lowest point of a path: the second, the eye, and its clearance (negative: inside the ground). */
export interface FlightLow {
  readonly t: number;
  readonly eye: Vec3;
  readonly clearanceM: number;
}

/** A named point of the world a person aims at ("over the summit"), in the path's units. */
export interface FlightMark {
  readonly name: string;
  readonly at: Vec3;
  readonly note: string;
}

/** What an engine tells the flight tools. Every function is pure in its arguments (the params as the film holds them). */
export interface FlightWorld {
  /** The least clearance a path keeps, metres. */
  readonly minClearanceM: number;
  /** What the clearance is measured to, in a few words ("the highest ground within 60 m of the eye, or the sea"). */
  readonly floor: string;
  /** The flight the layer flies without a path of its own, as keys. */
  ownKeys(params: Params): FlightKeys;
  /** The lowest point of a path over the world these params grow. */
  low(params: Params, keys: FlightKeys): FlightLow;
  /** How a second of the layer maps to a second of the path, in one sentence. */
  timing(params: Params): string;
  /** Named points, and plain notes on what the world has and has not. */
  marks?(params: Params): { marks: FlightMark[]; notes: string[] };
}

const worlds = new Map<FlightScene, FlightWorld>();

/** Register an engine's flight world for this process. Returns the undo (for tests). */
export function registerFlightWorld(scene: FlightScene, world: FlightWorld): () => void {
  worlds.set(scene, world);
  return () => {
    if (worlds.get(scene) === world) worlds.delete(scene);
  };
}

/** One single-scene render: the film as it is, the scene, a stretch of it, a size, and where the video goes. */
export interface SceneRenderRequest {
  readonly spec: FilmSpec;
  readonly scene: string;
  /** Seconds inside the scene. */
  readonly fromS: number;
  readonly toS: number;
  /** 'engine': the scene's parked engine layers alone; 'film': the scene as the film plays it. */
  readonly layers: 'engine' | 'film';
  readonly scale: number;
  /** The film's folder: relative `src` values resolve against it. */
  readonly mediaDir: string;
  /** Absolute path of the video to write (inside `mediaDir`). */
  readonly out: string;
}

export interface SceneRenderOutput {
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  /** Wall-clock seconds the render took. */
  readonly seconds: number;
}

export type SceneRenderer = (req: SceneRenderRequest) => Promise<SceneRenderOutput>;

let renderer: SceneRenderer | null = null;

/** Register the process's scene renderer (the editor runs the film export). Returns the undo. */
export function registerSceneRenderer(fn: SceneRenderer): () => void {
  renderer = fn;
  return () => {
    if (renderer === fn) renderer = null;
  };
}

const round = (v: number, d = 3): number => Math.round(v * 10 ** d) / 10 ** d;

function flightLayerOf(spec: FilmSpec, sceneId: string, layerId: string): { scene: Scene; layer: Layer & { generator: FlightScene } } {
  const scene = spec.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Refusal(`There is no scene ${sceneId}. Scenes: ${spec.scenes.map((s) => s.id).join(', ')}.`, { code: 'SCENE_UNKNOWN', details: { sceneId } });
  const layer = scene.layers.find((l) => l.id === layerId);
  if (!layer) throw new Refusal(`Scene ${sceneId} has no layer ${layerId}. Layers: ${scene.layers.map((l) => l.id).join(', ')}.`, { code: 'LAYER_UNKNOWN', details: { sceneId, layerId } });
  if (!isFlightLayer(layer)) {
    throw new Refusal(`Layer ${sceneId}/${layerId} is not a 3D engine layer: only an island or a city layer flies a camera path.`, { code: 'NOT_FLIGHT', details: { sceneId, layerId } });
  }
  return { scene, layer };
}

function worldOf(engine: FlightScene): FlightWorld {
  const world = worlds.get(engine);
  if (!world) {
    throw new Refusal(`This editor has no ${engine} engine loaded, so it can not read the ${engine}'s own flight or check a path against its ground. Nothing was changed.`, {
      code: 'ENGINE_MISSING',
      details: { engine },
    });
  }
  return world;
}

/** The keys a layer flies now: its own path, or the engine's flight read as keys. */
function currentKeys(scene: Scene, layer: Layer & { generator: FlightScene }): { keys: FlightKeys; source: 'path' | 'own'; artifact?: string } {
  const path = layerFlightPath(scene, layer);
  if (path) {
    if (path.keys && path.artifact) return { keys: path.keys, source: 'path', artifact: path.artifact.id };
    const id = String(layer.params?.['path']);
    throw new Refusal(
      path.artifact
        ? `The camera path ${id} of ${scene.id}/${layer.id} is a file (${path.artifact.src}), not keys kept in the film; the flight tools edit keys kept in the film. studio_flight_reset clears it.`
        : `Layer ${scene.id}/${layer.id} names camera path "${id}", but scene ${scene.id} has no artifact of that id. studio_flight_reset clears it.`,
      { code: 'PATH_UNREADABLE', details: { sceneId: scene.id, layerId: layer.id, path: id } },
    );
  }
  return { keys: worldOf(layer.generator).ownKeys(layer.params ?? {}), source: 'own' };
}

const horizontal = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[2] - b[2]);

function lowOf(world: FlightWorld, params: Params, keys: FlightKeys): { t: number; eye: number[]; clearanceM: number } {
  const low = world.low(params, keys);
  return { t: round(low.t), eye: low.eye.map((v) => round(v, 1)), clearanceM: round(low.clearanceM, 2) };
}

const where = { scene: z.string().describe('Scene id'), layer: z.string().describe('Id of a procedural layer whose generator is "island" or "city"') };

export const studioFlightGet = defineTool({
  name: 'studio_flight_get',
  summary: 'Reads the camera path of a 3D island or city layer as keys, with named points to aim at and the lowest the camera comes.',
  description:
    'Read the camera path of an "island" or "city" layer as keys: { index, at (path second), eye [x, y, z], look [x, y, z], fovDeg?, ease? }, metres, y up. A layer without a path of its own gets its engine\'s flight read as keys (edit them with studio_flight_keys_set and it becomes the layer\'s path). Also: how layer seconds map to path seconds, named points (marks) with the key nearest each, notes on what the world has, and the lowest clearance.',
  write: false,
  schema: z.object(where),
  run: async (args, run): Promise<ToolResult> => {
    const spec = await run.open();
    const { scene, layer } = flightLayerOf(spec, args.scene, args.layer);
    const { keys, source, artifact } = currentKeys(scene, layer);
    const world = worlds.get(layer.generator);
    const params = layer.params ?? {};
    const seconds = flightSeconds(keys);
    const named = world?.marks?.(params);
    const marks = named?.marks.map((m) => {
      let best = 0;
      keys.keys.forEach((k, i) => {
        if (horizontal(k.eye, m.at) < horizontal(keys.keys[best]!.eye, m.at)) best = i;
      });
      const k = keys.keys[best]!;
      return { ...m, nearestKey: { index: best, at: k.at, horizontalM: round(horizontal(k.eye, m.at), 1), aboveM: round(k.eye[1] - m.at[1], 1) } };
    });
    const what = source === 'path' ? `its camera path ${artifact}` : `the ${layer.generator}'s own flight (no path of its own yet: these keys are that flight, read within the tolerance of a recorded path)`;
    return {
      success: true,
      message: `${scene.id}/${layer.id} flies ${what}: ${keys.keys.length} keys over ${seconds} s.${world ? ` ${world.timing(params)}` : ''}`,
      draftVersion: spec.draft.version,
      engine: layer.generator,
      source,
      ...(artifact ? { artifact } : {}),
      interpolation: keys.interpolation,
      seconds,
      keys: keys.keys.map((k, index) => ({ index, ...k })),
      ...(world ? { lowest: lowOf(world, params, keys), minClearanceM: world.minClearanceM, floor: world.floor } : {}),
      ...(marks ? { marks, notes: named!.notes } : {}),
    };
  },
});

const Vec = z.tuple([z.number(), z.number(), z.number()]);
const KeyArg = FlightKeySchema.extend({
  at: z.number().min(0).describe('Path second'),
  eye: Vec.describe('Camera position [x, y, z], metres, y up'),
  look: Vec.describe('Point the camera aims at [x, y, z]'),
});
const MoveArg = z.object({
  index: z.number().int().min(0).describe('Index of the key as studio_flight_get lists it (before this call)'),
  at: z.number().min(0).optional().describe('New path second; may not pass a neighbouring key'),
  eye: Vec.optional().describe('New eye'),
  look: Vec.optional().describe('New aim point'),
  shiftEye: Vec.optional().describe('Add to the eye, metres; [0, 20, 0] raises the camera 20 m'),
  shiftLook: Vec.optional().describe('Add to the aim point, metres'),
  fovDeg: z.number().gt(0).lt(180).optional().describe('Vertical field of view, degrees'),
  ease: EaseSchema.optional().describe('Time warp of the span that starts at this key'),
});

type KeyEdits = {
  keys?: z.infer<typeof KeyArg>[] | undefined;
  add?: z.infer<typeof KeyArg>[] | undefined;
  move?: z.infer<typeof MoveArg>[] | undefined;
  remove?: number[] | undefined;
};

const plus = (a: readonly number[], b: readonly number[]): [number, number, number] => [a[0]! + b[0]!, a[1]! + b[1]!, a[2]! + b[2]!];

/** Apply the edits to the keys (indexes are of the keys before the call): move, then remove, then add each key at its second. */
export function editKeys(base: readonly FlightKey[], edits: KeyEdits): FlightKey[] {
  const patching = edits.add !== undefined || edits.move !== undefined || edits.remove !== undefined;
  if (edits.keys !== undefined) {
    if (patching) throw new Refusal('Give either keys (the whole path) or add / move / remove (a patch of it), not both. Nothing was changed.', { code: 'BAD_ARGS' });
    return edits.keys.map((k) => ({ ...k }));
  }
  if (!patching) throw new Refusal('Nothing to do: give keys, or add, move or remove. Nothing was changed.', { code: 'BAD_ARGS' });
  const touched = [...(edits.move ?? []).map((m) => m.index), ...(edits.remove ?? [])];
  const out = touched.filter((i) => i >= base.length);
  if (out.length > 0) throw new Refusal(`There is no key ${out.join(', ')}: the path has keys 0..${base.length - 1}. Nothing was changed.`, { code: 'BAD_ARGS', details: { keys: base.length } });
  const twice = touched.filter((i, n) => touched.indexOf(i) !== n);
  if (twice.length > 0) throw new Refusal(`Key ${[...new Set(twice)].join(', ')} is named twice (moved and removed, or moved twice). Nothing was changed.`, { code: 'BAD_ARGS' });
  const keys: FlightKey[] = base.map((k) => ({ ...k }));
  for (const m of edits.move ?? []) {
    const k = keys[m.index]!;
    let eye: [number, number, number] = m.eye ? [...m.eye] : [...k.eye];
    let look: [number, number, number] = m.look ? [...m.look] : [...k.look];
    if (m.shiftEye) eye = plus(eye, m.shiftEye);
    if (m.shiftLook) look = plus(look, m.shiftLook);
    keys[m.index] = { ...k, ...(m.at !== undefined ? { at: m.at } : {}), eye, look, ...(m.fovDeg !== undefined ? { fovDeg: m.fovDeg } : {}), ...(m.ease !== undefined ? { ease: m.ease } : {}) };
  }
  const gone = new Set(edits.remove ?? []);
  const kept = keys.filter((_, i) => !gone.has(i));
  for (const add of edits.add ?? []) {
    const at = kept.findIndex((k) => k.at > add.at);
    kept.splice(at < 0 ? kept.length : at, 0, { ...add });
  }
  return kept;
}

/** Keys as a checked path of `engine`, or a refusal saying what is wrong with them. */
function pathOf(engine: FlightScene, keys: FlightKey[]): FlightKeys {
  const parsed = FlightKeysSchema.safeParse({ version: 1, scene: engine, interpolation: 'hermite', keys });
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.length > 0 ? `${i.path.join('.')}: ` : ''}${i.message}`);
    throw new Refusal(`Those keys are not a path: ${problems.join('; ')}. Nothing was changed.`, { code: 'BAD_KEYS', details: { problems } });
  }
  return parsed.data;
}

function refuseLow(world: FlightWorld, params: Params, keys: FlightKeys): ReturnType<typeof lowOf> {
  const low = lowOf(world, params, keys);
  if (low.clearanceM < world.minClearanceM) {
    throw new Refusal(
      `At path second ${low.t} the camera (${low.eye.join(', ')}) is ${low.clearanceM} m from ${world.floor}; a path keeps at least ${world.minClearanceM} m. Raise or move the keys around that second. Nothing was changed.`,
      { code: 'PATH_TOO_LOW', details: { ...low, minClearanceM: world.minClearanceM } },
    );
  }
  return low;
}

export const studioFlightKeysSet = defineTool({
  name: 'studio_flight_keys_set',
  summary: 'Replaces or patches the camera path keys of a 3D island or city layer, refusing a path that runs backwards in time or into the ground.',
  description:
    'Edit the camera path of an "island" or "city" layer: keys (the whole path), or a patch of the keys studio_flight_get lists: move (index + at / eye / look / shiftEye / shiftLook / fovDeg / ease), remove (indexes), add (keys, placed by their second). Indexes are those before the call. Times must rise; a path that comes closer to the ground (the city: to any surface) than the engine\'s floor is refused. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    ...where,
    keys: z.array(KeyArg).optional().describe('The whole path, replacing it: at least two keys, times rising'),
    add: z.array(KeyArg).optional().describe('Keys to add'),
    move: z.array(MoveArg).optional().describe('Keys to change'),
    remove: z.array(z.number().int().min(0)).optional().describe('Indexes of keys to remove'),
    apply: z.boolean().optional().describe('Write the change. Without it the call is a preview'),
    planHash: z.string().optional().describe('The planHash the preview returned; needed with apply: true'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { scene: args.scene, layer: args.layer, keys: args.keys, add: args.add, move: args.move, remove: args.remove };
    let low: ReturnType<typeof lowOf> | null = null;
    let made: FlightKeys | null = null;
    return runPreviewed(
      run,
      'studio_flight_keys_set',
      args,
      opArgs,
      (spec) => {
        const { scene, layer } = flightLayerOf(spec, args.scene, args.layer);
        const world = worldOf(layer.generator);
        const base = currentKeys(scene, layer);
        made = pathOf(layer.generator, editKeys(base.keys.keys, args));
        low = refuseLow(world, layer.params ?? {}, made);
        return flightPathSet(spec, { sceneId: scene.id, layerId: layer.id, keys: made }, { expectedDraftVersion: spec.draft.version });
      },
      () => `The camera path of ${args.scene}/${args.layer} has ${made!.keys.length} keys over ${flightSeconds(made!)} s; the camera comes no closer than ${low!.clearanceM} m (at path second ${low!.t}).`,
      'The camera path already has those keys.',
      () => ({ path: { keys: made!.keys.length, seconds: flightSeconds(made!), lowest: low } }),
    );
  },
});

export const studioFlightReset = defineTool({
  name: 'studio_flight_reset',
  summary: "Takes the camera path off a 3D island or city layer: it flies its engine's own flight again.",
  description:
    'Take the camera path off an "island" or "city" layer: the layer flies its engine\'s own flight again (the island\'s route, the city\'s zoom-out), and the path artifact goes when nothing else names it. Previews until you repeat it with apply: true and the preview\'s planHash.',
  write: true,
  schema: z.object({
    ...where,
    apply: z.boolean().optional().describe('Write the change. Without it the call is a preview'),
    planHash: z.string().optional().describe('The planHash the preview returned; needed with apply: true'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: (args, run) => {
    const opArgs = { sceneId: args.scene, layerId: args.layer, keys: null };
    return runPreviewed(
      run,
      'studio_flight_reset',
      args,
      opArgs,
      (spec) => flightPathSet(spec, opArgs, { expectedDraftVersion: spec.draft.version }),
      () => `${args.scene}/${args.layer} flies its engine's own flight again.`,
      `${args.scene}/${args.layer} already flies its engine's own flight.`,
    );
  },
});

/** Where a render goes: `renders/<scene>-<layers>-<8 hex of what it shows>.mp4`, inside the film's folder. */
export function renderFile(spec: FilmSpec, req: Pick<SceneRenderRequest, 'scene' | 'fromS' | 'toS' | 'layers' | 'scale'>): string {
  const scene = spec.scenes.find((s) => s.id === req.scene);
  const hash = sha256Hex(stableJson({ scene, fromS: req.fromS, toS: req.toS, layers: req.layers, scale: req.scale })).slice(0, 8);
  return `renders/${req.scene}-${req.layers}-${hash}.mp4`;
}

export const studioSceneRender = defineTool({
  name: 'studio_scene_render',
  summary: "Renders one scene (by default its parked 3D engine layers alone) to a video and adds it to the scene as a parked video layer.",
  description:
    'Render one scene to an mp4 in the film\'s folder (renders/) and add it to the scene as a NEW parked video layer plus a video artifact; nothing the scene plays changes. layers: "engine" (default) renders the scene\'s parked 3D engine layers alone, "film" the scene as it plays. fromS/toS: seconds inside the scene (default: all of it). scale: share of the film\'s size (default 0.5). Takes a while; returns the file and the seconds it took.',
  write: true,
  schema: z.object({
    scene: z.string().describe('Scene id'),
    fromS: z.number().min(0).optional().describe('Second inside the scene to start at (default 0)'),
    toS: z.number().positive().optional().describe('Second inside the scene to stop at (default: its end)'),
    layers: z.enum(['engine', 'film']).optional().describe('"engine": the parked engine layers alone (default); "film": the scene as it plays'),
    scale: z.number().min(0.05).max(1).optional().describe('Share of the film\'s width and height, 0.05..1 (default 0.5)'),
    expectedDraftVersion: expectedDraftVersionArg,
  }),
  run: async (args, run): Promise<ToolResult> => {
    const spec = await run.open(args.expectedDraftVersion);
    const scene = spec.scenes.find((s) => s.id === args.scene);
    if (!scene) throw new Refusal(`There is no scene ${args.scene}. Scenes: ${spec.scenes.map((s) => s.id).join(', ')}.`, { code: 'SCENE_UNKNOWN', details: { sceneId: args.scene } });
    if (scene.parked) throw new Refusal(`Scene ${args.scene} is parked: it has no place in the film to render. Unpark it first.`, { code: 'SCENE_PARKED', details: { sceneId: args.scene } });
    const fromS = args.fromS ?? 0;
    const toS = Math.min(args.toS ?? scene.durMs / 1000, scene.durMs / 1000);
    if (!(fromS < toS)) throw new Refusal(`Seconds ${fromS}..${toS} are not a stretch of scene ${args.scene} (0..${scene.durMs / 1000} s).`, { code: 'WINDOW_OUT_OF_SCENE' });
    const mediaDir = run.store.mediaDir;
    if (mediaDir === null) throw new Refusal('This film is not kept in a folder, so there is nowhere to put a render.', { code: 'NO_MEDIA_DIR' });
    if (!renderer) throw new Refusal('This editor can not render: no renderer is loaded (the film export runs in the editor\'s server).', { code: 'RENDER_MISSING' });
    const layers = args.layers ?? 'engine';
    const scale = args.scale ?? 0.5;
    const file = renderFile(spec, { scene: args.scene, fromS, toS, layers, scale });
    const out = resolve(mediaDir, file);
    let made: SceneRenderOutput;
    try {
      made = await renderer({ spec, scene: args.scene, fromS, toS, layers, scale, mediaDir, out });
    } catch (err) {
      throw new Refusal(`The render failed: ${err instanceof Error ? err.message : String(err)}. Nothing was changed.`, { code: 'RENDER_FAILED' });
    }
    const bytes = await readFile(out);
    const src = file;
    // the film may have moved on while the render ran: the render goes into the film as it is now
    const now = await run.open();
    const result = sceneRenderAdd(
      now,
      {
        sceneId: args.scene,
        src,
        fromMs: Math.round(fromS * 1000),
        toMs: Math.round(toS * 1000),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.length,
        note: `${layers === 'engine' ? 'the parked engine layers alone' : 'the scene as it plays'}, ${made.width}x${made.height}, ${made.frames} frames, rendered in ${round(made.seconds, 1)} s`,
      },
      { expectedDraftVersion: now.draft.version },
    );
    if (!result.ok) refuseWith(result);
    const after = await run.commit(now, result.spec);
    const id = String(result.changes[1]?.layerId);
    return writeAnswer(
      `Rendered ${args.scene} ${fromS}-${toS} s (${layers === 'engine' ? 'engine layers' : 'as it plays'}) to ${src}, ${made.width}x${made.height}, in ${round(made.seconds, 1)} s; it is in the scene as parked video layer ${id}.`,
      after,
      result.changes,
      { file: src, path: out, seconds: round(made.seconds, 2), durationS: round(toS - fromS), frames: made.frames, width: made.width, height: made.height, layer: id, artifact: id },
    );
  },
});

export const FLIGHT_TOOLS = [studioFlightGet, studioFlightKeysSet, studioFlightReset, studioSceneRender] as const;

