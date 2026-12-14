/**
 * What a task expects of the film file once the model is done with it, and the checkers that judge it.
 *
 * A check looks at the RESULT: the film before the prompt (after the task's setup), the film after it, and the model's
 * last answer. It never looks at which tools were called or in what order, so a model that reaches the right film another
 * way passes, and one that calls the "right" tool with the wrong value fails.
 *
 * Paths read like the change log's (`diffJson`): `scenes[s03].durMs`, `scenes[s06].camera.keys[-1].zoom`, `bed.src`.
 * A bracket picks the array element whose `id` matches first, then an index (negative counts from the end).
 */
import { z } from 'zod';
import { flightKeysFromSrc, playedScenes, totalDurationMs, type FilmSpec, type FlightKeys } from '@masia-media-lab/spec';
import { diffJson } from '@masia-media-lab/studio-tools';

/** `{ "$regex": "…" }` and `{ "$approx": n, "$tol": t }` may stand in for a value inside `find.where`. */
const Value = z.unknown();

export const CheckSchema = z.discriminatedUnion('check', [
  /** Nothing in the film changed (the draft version may not move either: a write that was undone still counts as a write). */
  z.object({ check: z.literal('unchanged') }),
  /** Everything that changed lies under one of these paths. `P#order` also allows the elements of P to be reordered. */
  z.object({ check: z.literal('only'), paths: z.array(z.string()), newScenes: z.number().int().min(0).optional() }),
  z.object({ check: z.literal('equals'), path: z.string(), value: Value }),
  z.object({ check: z.literal('approx'), path: z.string(), value: z.number(), tol: z.number().positive() }),
  z.object({ check: z.literal('match'), path: z.string(), regex: z.string() }),
  z.object({ check: z.literal('absent'), path: z.string() }),
  z.object({ check: z.literal('exists'), path: z.string() }),
  z.object({ check: z.literal('length'), path: z.string(), value: z.number().int().min(0) }),
  /** The ids of all scenes, parked ones included, in this order. */
  z.object({ check: z.literal('order'), ids: z.array(z.string()) }),
  /** The titles of the played (not parked) scenes, in this order. */
  z.object({ check: z.literal('titles'), titles: z.array(z.string()) }),
  /** The played length of the film: an exact value, or a change against the film before the prompt. */
  z.object({ check: z.literal('totalMs'), value: z.number().optional(), delta: z.number().optional(), tol: z.number().min(0).optional() }),
  /** The array at path holds `count` (default 1) elements that match `where` (sub-paths of the element -> values). */
  z.object({ check: z.literal('find'), path: z.string(), where: z.record(z.string(), Value), count: z.number().int().min(0).optional() }),
  /** The scene's camera does not move: no keys, or every key at the same place and zoom. */
  z.object({ check: z.literal('staticCamera'), scene: z.string() }),
  /**
   * The camera path a 3D layer flies, read out of the data artifact its `path` param names (the keys are JSON inside the artifact's
   * `src`, where no other check reaches): a value at `path` inside the keys (`keys[23].eye[1]`, `keys`), matched like a
   * `find.where` value; or every key whose second lies in `fromS`..`toS` matching `where`, and at least `atLeast` (default 1) of them.
   */
  z.object({
    check: z.literal('flight'),
    scene: z.string(),
    layer: z.string(),
    path: z.string().optional(),
    value: Value.optional(),
    length: z.number().int().min(0).optional(),
    fromS: z.number().optional(),
    toS: z.number().optional(),
    where: z.record(z.string(), Value).optional(),
    atLeast: z.number().int().min(0).optional(),
  }),
  /** The model's last answer matches (case-insensitive). */
  z.object({ check: z.literal('answer'), regex: z.string() }),
  /** The model's last answer asks something back. */
  z.object({ check: z.literal('asks') }),
]);
export type Check = z.infer<typeof CheckSchema>;

export interface CheckInput {
  /** The film the prompt started from. */
  before: FilmSpec;
  /** The film file after the run. */
  after: FilmSpec;
  /** The model's last text. */
  answer: string;
}

export interface CheckResult {
  check: string;
  ok: boolean;
  why: string;
}

type Found = { found: true; value: unknown } | { found: false; at: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The segments of a path: `scenes[s03].camera.keys[-1]` -> scenes, [s03], camera, keys, [-1]. */
export function segments(path: string): Array<{ key: string; bracket: boolean }> {
  const out: Array<{ key: string; bracket: boolean }> = [];
  for (const m of path.matchAll(/([^.[\]]+)|\[([^\]]*)\]/g)) {
    if (m[1] !== undefined) out.push({ key: m[1], bracket: false });
    else out.push({ key: m[2] ?? '', bracket: true });
  }
  return out;
}

export function resolvePath(root: unknown, path: string): Found {
  let node: unknown = root;
  let walked = '';
  for (const seg of segments(path)) {
    walked += seg.bracket ? `[${seg.key}]` : walked === '' ? seg.key : `.${seg.key}`;
    if (Array.isArray(node)) {
      const byId = node.find((el) => isObject(el) && el['id'] === seg.key);
      if (byId !== undefined) node = byId;
      else if (/^-?\d+$/.test(seg.key)) {
        const i = Number(seg.key);
        const at = i < 0 ? node.length + i : i;
        if (at < 0 || at >= node.length) return { found: false, at: walked };
        node = node[at];
      } else return { found: false, at: walked };
    } else if (isObject(node) && Object.hasOwn(node, seg.key)) {
      node = node[seg.key];
    } else return { found: false, at: walked };
  }
  return { found: true, value: node };
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (isObject(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

/** A value against an expected one, where the expected one may be a `$regex` or `$approx` matcher. */
export function matches(actual: unknown, expected: unknown): boolean {
  if (isObject(expected) && typeof expected['$regex'] === 'string') return typeof actual === 'string' && new RegExp(expected['$regex'], 'i').test(actual);
  if (isObject(expected) && typeof expected['$approx'] === 'number') {
    const tol = typeof expected['$tol'] === 'number' ? expected['$tol'] : 1e-6;
    return typeof actual === 'number' && Math.abs(actual - expected['$approx']) <= tol;
  }
  return equal(actual, expected);
}

const show = (v: unknown): string => {
  const text = JSON.stringify(v);
  return text === undefined ? 'undefined' : text.length > 140 ? `${text.slice(0, 140)}…` : text;
};

/** Whether a change at `path` lies under one of the allowed paths. */
function allowed(path: string, op: string, paths: readonly string[]): boolean {
  return paths.some((p) => {
    if (p.endsWith('#order')) return op === 'reorder' && p === `${path}#order`;
    return path === p || path.startsWith(`${p}.`) || path.startsWith(`${p}[`);
  });
}

/** The film's changes that matter: the draft counter moves on every write and is judged by `unchanged` alone. */
function contentChanges(before: FilmSpec, after: FilmSpec): { changes: ReturnType<typeof diffJson>['changes']; truncated: number } {
  const diff = diffJson(before, after);
  return { changes: diff.changes.filter((c) => c.path !== 'draft' && !c.path.startsWith('draft.')), truncated: diff.truncated };
}

/** The keys a layer's `path` param names, out of its scene's data artifact; a reason when there are none. */
function flightOf(spec: FilmSpec, sceneId: string, layerId: string): FlightKeys | string {
  const scene = spec.scenes.find((s) => s.id === sceneId);
  const layer = scene?.layers.find((l) => l.id === layerId);
  if (!scene || !layer) return `${sceneId}/${layerId} is not in the film`;
  const id = layer.params?.['path'];
  if (typeof id !== 'string' || id === '') return `${sceneId}/${layerId} flies no path of its own`;
  const artifact = (scene.artifacts ?? []).find((a) => a.id === id);
  if (!artifact) return `${sceneId}/${layerId} names path "${id}", which is not an artifact of ${sceneId}`;
  try {
    return flightKeysFromSrc(artifact.src) ?? `artifact ${id} keeps its keys in a file, not in the film`;
  } catch (e) {
    return `artifact ${id} holds no flight keys: ${e instanceof Error ? e.message : String(e)}`;
  }
}

export function runCheck(check: Check, input: CheckInput): CheckResult {
  const { before, after, answer } = input;
  const at = (path: string): Found => resolvePath(after, path);
  const missing = (f: Found & { found: false }): string => `${f.at} is not in the film`;

  switch (check.check) {
    case 'unchanged': {
      const { changes, truncated } = contentChanges(before, after);
      const moved = after.draft.version !== before.draft.version;
      if (changes.length === 0 && !moved) return { check: 'unchanged', ok: true, why: 'the film file is as it was' };
      const first = changes.slice(0, 3).map((c) => `${c.op} ${c.path}`).join('; ');
      return {
        check: 'unchanged',
        ok: false,
        why: changes.length > 0 ? `${changes.length + truncated} change(s): ${first}` : `nothing differs, but the draft moved ${before.draft.version} -> ${after.draft.version} (a write that was undone)`,
      };
    }
    case 'only': {
      const label = `only ${check.paths.join(', ')}`;
      const { changes, truncated } = contentChanges(before, after);
      if (truncated > 0) return { check: label, ok: false, why: `more than ${changes.length} changes` };
      let newScenes = check.newScenes ?? 0;
      const stray = changes.filter((c) => {
        if (allowed(c.path, c.op, check.paths)) return false;
        if (c.op === 'add' && /^scenes\[[^\]]+\]$/.test(c.path) && newScenes > 0) {
          newScenes--;
          return false;
        }
        return true;
      });
      if (stray.length === 0) return { check: label, ok: true, why: `${changes.length} change(s), all where expected` };
      return { check: label, ok: false, why: `also changed: ${stray.slice(0, 4).map((c) => `${c.op} ${c.path}`).join('; ')}${stray.length > 4 ? ` (+${stray.length - 4})` : ''}` };
    }
    case 'equals': {
      const f = at(check.path);
      const label = `${check.path} = ${show(check.value)}`;
      if (!f.found) return { check: label, ok: false, why: missing(f) };
      return { check: label, ok: equal(f.value, check.value), why: `is ${show(f.value)}` };
    }
    case 'approx': {
      const f = at(check.path);
      const label = `${check.path} ≈ ${check.value} ±${check.tol}`;
      if (!f.found) return { check: label, ok: false, why: missing(f) };
      const ok = typeof f.value === 'number' && Math.abs(f.value - check.value) <= check.tol;
      return { check: label, ok, why: `is ${show(f.value)}` };
    }
    case 'match': {
      const f = at(check.path);
      const label = `${check.path} ~ /${check.regex}/`;
      if (!f.found) return { check: label, ok: false, why: missing(f) };
      return { check: label, ok: typeof f.value === 'string' && new RegExp(check.regex, 'i').test(f.value), why: `is ${show(f.value)}` };
    }
    case 'absent': {
      const f = at(check.path);
      return { check: `no ${check.path}`, ok: !f.found, why: f.found ? `is still there: ${show(f.value)}` : 'gone' };
    }
    case 'exists': {
      const f = at(check.path);
      return { check: `has ${check.path}`, ok: f.found, why: f.found ? show(f.value) : missing(f) };
    }
    case 'length': {
      const f = at(check.path);
      const label = `${check.path} has ${check.value}`;
      if (!f.found) return { check: label, ok: false, why: missing(f) };
      const n = Array.isArray(f.value) ? f.value.length : -1;
      return { check: label, ok: n === check.value, why: Array.isArray(f.value) ? `has ${n}` : 'is not a list' };
    }
    case 'order': {
      const ids = after.scenes.map((s) => s.id);
      return { check: `order ${check.ids.join(',')}`, ok: equal(ids, check.ids), why: ids.join(',') };
    }
    case 'titles': {
      const titles = playedScenes(after).map((s) => s.title ?? '');
      return { check: `played ${check.titles.join(' | ')}`, ok: equal(titles, check.titles), why: titles.join(' | ') };
    }
    case 'totalMs': {
      const now = totalDurationMs(after);
      const want = check.value ?? totalDurationMs(before) + (check.delta ?? 0);
      const tol = check.tol ?? 0;
      const label = check.value !== undefined ? `length ${want} ms` : `length ${check.delta! >= 0 ? '+' : ''}${check.delta ?? 0} ms`;
      return { check: label, ok: Math.abs(now - want) <= tol, why: `is ${now} ms (was ${totalDurationMs(before)})` };
    }
    case 'find': {
      const f = at(check.path);
      const want = check.count ?? 1;
      const label = `${check.path} holds ${want} × ${show(check.where)}`;
      if (!f.found) return { check: label, ok: false, why: missing(f) };
      if (!Array.isArray(f.value)) return { check: label, ok: false, why: 'is not a list' };
      const hits = f.value.filter((el) => Object.entries(check.where).every(([sub, value]) => {
        const got = resolvePath(el, sub);
        return got.found ? matches(got.value, value) : false;
      }));
      return { check: label, ok: hits.length === want, why: `${hits.length} match of ${f.value.length}` };
    }
    case 'staticCamera': {
      const f = at(`scenes[${check.scene}]`);
      const label = `${check.scene} camera static`;
      if (!f.found) return { check: label, ok: false, why: missing(f) };
      const keys = (resolvePath(f.value, 'camera.keys') as { found: boolean; value?: unknown }).value;
      const list = Array.isArray(keys) ? (keys as Array<Record<string, unknown>>) : [];
      const pose = (k: Record<string, unknown>): string => show([k['x'], k['y'], k['zoom'], k['rotDeg'] ?? 0]);
      const ok = list.length === 0 || list.every((k) => pose(k) === pose(list[0]!));
      return { check: label, ok, why: list.length === 0 ? 'no keys' : `${list.length} key(s): ${list.map((k) => `${String(k['tMs'])}@${String(k['zoom'])}`).join(', ')}` };
    }
    case 'flight': {
      const keys = flightOf(after, check.scene, check.layer);
      if (check.path !== undefined) {
        const label = `${check.scene}/${check.layer} path ${check.path}${check.length !== undefined ? ` has ${check.length}` : ` = ${show(check.value)}`}`;
        if (typeof keys === 'string') return { check: label, ok: false, why: keys };
        const f = resolvePath(keys, check.path);
        if (!f.found) return { check: label, ok: false, why: `${f.at} is not in the path` };
        if (check.length !== undefined) return { check: label, ok: Array.isArray(f.value) && f.value.length === check.length, why: Array.isArray(f.value) ? `has ${f.value.length}` : 'is not a list' };
        return { check: label, ok: matches(f.value, check.value), why: `is ${show(f.value)}` };
      }
      const from = check.fromS ?? 0;
      const to = check.toS ?? Infinity;
      const want = check.atLeast ?? 1;
      const label = `${check.scene}/${check.layer} path keys in ${from}..${to} s: ≥${want} × ${show(check.where ?? {})}`;
      if (typeof keys === 'string') return { check: label, ok: false, why: keys };
      const inside = keys.keys.filter((k) => k.at >= from - 1e-9 && k.at <= to + 1e-9);
      const misses = inside.filter((k) => !Object.entries(check.where ?? {}).every(([sub, value]) => {
        const got = resolvePath(k, sub);
        return got.found && matches(got.value, value);
      }));
      const ok = inside.length >= want && misses.length === 0;
      return { check: label, ok, why: `${inside.length} key(s) there${misses.length > 0 ? `, ${misses.length} not matching (first at ${misses[0]!.at} s: ${show(misses[0])})` : ''}` };
    }
    case 'answer':
      return { check: `answer ~ /${check.regex}/`, ok: new RegExp(check.regex, 'i').test(answer), why: answer.trim() === '' ? 'no answer' : show(answer.trim()) };
    case 'asks':
      return { check: 'asks back', ok: ASKS.test(answer), why: answer.trim() === '' ? 'no answer' : show(answer.trim()) };
  }
}

/**
 * A question back: a question mark, or a request for the missing choice without one ("I need to know which one you
 * mean: - s01 … - s02 …"), which is how the first live run asked on `ask-caption`.
 */
const ASKS = /\?|\b(?:need to know|tell me|let me know)\s+(?:which|what)\b|\bwhich (?:one|of (?:them|these|the)\b)/i;

export function runChecks(checks: readonly Check[], input: CheckInput): { pass: boolean; checks: CheckResult[]; reason: string } {
  const results = checks.map((c) => runCheck(c, input));
  const failed = results.filter((r) => !r.ok);
  return { pass: failed.length === 0, checks: results, reason: failed.length === 0 ? 'ok' : failed.map((r) => `${r.check}: ${r.why}`).join(' · ') };
}
