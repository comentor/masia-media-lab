/** Camera ops: read the keys (and optionally a sampled state), replace the keys. */
import { z } from 'zod';
import { CameraKeySchema, LIMITS, type CameraKey, type FilmSpec } from '../schema.ts';
import { sampleCamera, type CameraState } from '../camera.ts';
import { checkDraft, clone, commit, parseArgs, refuse, roundTo, type Change, type OpResult, type Refusal, type WriteOpts } from './result.ts';
import { findScene, isRefusal } from './util.ts';

export const CameraReadArgs = z.object({
  sceneId: z.string().min(1),
  /** Also return the interpolated camera at this scene time. */
  atMs: z.number().int().min(0).optional(),
});

export interface CameraReadResult {
  ok: true;
  draftVersion: number;
  sceneId: string;
  durMs: number;
  keys: CameraKey[];
  sample: CameraState | null;
}

/** Read op: needs no draft version. */
export function cameraRead(spec: FilmSpec, args: z.input<typeof CameraReadArgs>): CameraReadResult | Refusal {
  const a = parseArgs(CameraReadArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  return {
    ok: true,
    draftVersion: spec.draft.version,
    sceneId: scene.id,
    durMs: scene.durMs,
    keys: clone(scene.camera.keys),
    sample: a.value.atMs === undefined ? null : sampleCamera(scene.camera, a.value.atMs),
  };
}

export const CameraSetArgs = z.object({
  sceneId: z.string().min(1),
  /** The whole new key list. [] removes the camera move (static, identity). */
  keys: z.array(CameraKeySchema),
});

/**
 * Replace a scene's camera keys. Keys must be strictly ascending, inside the scene and within the camera
 * limits; otherwise CAMERA_KEYS_ILLEGAL and nothing changes. Values are stored at the precision the
 * editor works at: 0.001 for position and zoom, 0.1 degree for rotation.
 */
export function cameraSet(spec: FilmSpec, args: z.input<typeof CameraSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(CameraSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const problems: string[] = [];
  const keys: CameraKey[] = a.value.keys.map((k, i) => {
    if (i > 0 && k.tMs <= a.value.keys[i - 1]!.tMs) problems.push(`key ${i} (t=${k.tMs}) is not after key ${i - 1} (t=${a.value.keys[i - 1]!.tMs})`);
    if (k.tMs > scene.durMs) problems.push(`key ${i} sits at ${k.tMs} ms, after the scene ends (${scene.durMs} ms)`);
    const { zoom, cameraOffset: off, rotDeg } = LIMITS;
    if (k.zoom < zoom.min || k.zoom > zoom.max) problems.push(`key ${i} zoom ${k.zoom} is outside ${zoom.min}..${zoom.max}`);
    if (Math.abs(k.x) > off.max || Math.abs(k.y) > off.max) problems.push(`key ${i} offset (${k.x}, ${k.y}) is outside +-${off.max}`);
    if (Math.abs(k.rotDeg ?? 0) > rotDeg.max) problems.push(`key ${i} rotation ${k.rotDeg} is outside +-${rotDeg.max}`);
    return {
      tMs: k.tMs, x: roundTo(k.x, 0.001), y: roundTo(k.y, 0.001), zoom: roundTo(k.zoom, 0.001),
      ...(k.rotDeg !== undefined ? { rotDeg: roundTo(k.rotDeg, 0.1) } : {}),
      ...(k.ease ? { ease: k.ease } : {}),
    };
  });
  if (problems.length > 0) return refuse('CAMERA_KEYS_ILLEGAL', `Camera keys rejected: ${problems.join('; ')}.`, { problems });
  if (JSON.stringify(keys) === JSON.stringify(scene.camera.keys)) return commit(spec, spec, []);
  const next = clone(spec);
  next.scenes.find((s) => s.id === scene.id)!.camera = { keys };
  return commit(spec, next, [{ kind: 'camera.set', sceneId: scene.id, field: 'keys', from: scene.camera.keys.length, to: keys.length, note: `${keys.length} key(s)` }]);
}

const ms = z.number().int().min(0);

export const CameraKeysSetArgs = z
  .object({
    sceneId: z.string().min(1),
    /** Change keys: each names a key by the time it sits at now, and gives the fields that change (tMs moves it). */
    set: z.array(z.object({ tMs: ms, to: CameraKeySchema.partial() })).optional(),
    /** New keys. */
    add: z.array(CameraKeySchema).optional(),
    /** Times of the keys to remove. */
    remove: z.array(ms).optional(),
  })
  .refine((a) => (a.set?.length ?? 0) + (a.add?.length ?? 0) + (a.remove?.length ?? 0) > 0, { message: 'name at least one key to set, add or remove' });

/**
 * Change a scene's camera key by key: the keys named by their time are changed or removed, the new ones added, the rest stay.
 * The list is put in time order and judged like `cameraSet` (strictly ascending, inside the scene, within the limits).
 */
export function cameraKeysSet(spec: FilmSpec, args: z.input<typeof CameraKeysSetArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(CameraKeysSetArgs, args);
  if (!a.ok) return a;
  const scene = findScene(spec, a.value.sceneId);
  if (isRefusal(scene)) return scene;
  const keys = clone(scene.camera.keys);
  const unknown = [...(a.value.remove ?? []), ...(a.value.set ?? []).map((s) => s.tMs)].filter((t) => !keys.some((k) => k.tMs === t));
  if (unknown.length > 0) {
    return refuse('CAMERA_KEY_UNKNOWN', `Scene ${scene.id} has no camera key at ${unknown.join(', ')} ms. Keys sit at: ${keys.map((k) => k.tMs).join(', ') || '(none)'} ms.`, { sceneId: scene.id, unknown });
  }
  const changes: Change[] = [];
  const kept = keys.filter((k) => !(a.value.remove ?? []).includes(k.tMs));
  for (const k of keys) if (!kept.includes(k)) changes.push({ kind: 'camera.key', sceneId: scene.id, field: `keys@${k.tMs}`, from: k, note: 'removed' });
  for (const edit of a.value.set ?? []) {
    const at = kept.findIndex((k) => k.tMs === edit.tMs);
    if (at < 0) return refuse('BAD_ARGS', `The key at ${edit.tMs} ms is both removed and changed.`, { tMs: edit.tMs });
    const before = kept[at]!;
    const after: CameraKey = { ...before, ...edit.to };
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    kept[at] = after;
    changes.push({ kind: 'camera.key', sceneId: scene.id, field: `keys@${edit.tMs}`, from: before, to: after });
  }
  for (const k of a.value.add ?? []) {
    kept.push(k);
    changes.push({ kind: 'camera.key', sceneId: scene.id, field: `keys@${k.tMs}`, to: k, note: 'added' });
  }
  kept.sort((x, y) => x.tMs - y.tMs);
  const out = cameraSet(spec, { sceneId: scene.id, keys: kept }, opts);
  if (!out.ok || out.changes.length === 0) return out;
  return { ...out, changes };
}
