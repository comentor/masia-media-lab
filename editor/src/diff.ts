/**
 * A small structural diff for the change log: what a tool call changed in the film spec, as paths a person can read
 * ("scenes[s03].durMs"). Arrays of objects that carry a string `id` are compared by id, so moving a scene shows up as
 * one reorder instead of a rewrite of every later index.
 */

export type ChangeOp = 'add' | 'remove' | 'set' | 'reorder';

export interface Change {
  path: string;
  op: ChangeOp;
  before?: unknown;
  after?: unknown;
}

export interface DiffResult {
  changes: Change[];
  /** How many further changes were dropped past the cap. */
  truncated: number;
}

const MAX_CHANGES = 80;
const MAX_STRING = 120;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function keyed(a: unknown[]): a is Array<Record<string, unknown> & { id: string }> {
  if (a.length === 0) return false;
  const seen = new Set<string>();
  for (const el of a) {
    if (!isObject(el) || typeof el['id'] !== 'string' || seen.has(el['id'])) return false;
    seen.add(el['id']);
  }
  return true;
}

/** Long strings and deep values are shortened so one log line stays one log line. */
export function brief(value: unknown): unknown {
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (value === null || typeof value !== 'object') return value;
  const text = JSON.stringify(value);
  if (text.length <= MAX_STRING * 2) return value;
  return Array.isArray(value) ? `[${value.length} items]` : `{${Object.keys(value).length} keys}`;
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function walk(before: unknown, after: unknown, path: string, out: Change[]): void {
  if (equal(before, after)) return;

  if (Array.isArray(before) && Array.isArray(after)) {
    if (keyed(before) && keyed(after)) {
      const beforeById = new Map(before.map((el) => [el.id, el]));
      const afterById = new Map(after.map((el) => [el.id, el]));
      for (const el of before) if (!afterById.has(el.id)) out.push({ path: `${path}[${el.id}]`, op: 'remove', before: brief(el) });
      for (const el of after) if (!beforeById.has(el.id)) out.push({ path: `${path}[${el.id}]`, op: 'add', after: brief(el) });
      for (const el of after) {
        const prev = beforeById.get(el.id);
        if (prev !== undefined) walk(prev, el, `${path}[${el.id}]`, out);
      }
      const keptBefore = before.filter((el) => afterById.has(el.id)).map((el) => el.id);
      const keptAfter = after.filter((el) => beforeById.has(el.id)).map((el) => el.id);
      if (!equal(keptBefore, keptAfter)) out.push({ path, op: 'reorder', before: keptBefore, after: keptAfter });
      return;
    }
    const shared = Math.min(before.length, after.length);
    for (let i = 0; i < shared; i++) walk(before[i], after[i], `${path}[${i}]`, out);
    for (let i = shared; i < before.length; i++) out.push({ path: `${path}[${i}]`, op: 'remove', before: brief(before[i]) });
    for (let i = shared; i < after.length; i++) out.push({ path: `${path}[${i}]`, op: 'add', after: brief(after[i]) });
    return;
  }

  if (isObject(before) && isObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      const sub = path === '' ? key : `${path}.${key}`;
      if (!(key in before)) out.push({ path: sub, op: 'add', after: brief(after[key]) });
      else if (!(key in after)) out.push({ path: sub, op: 'remove', before: brief(before[key]) });
      else walk(before[key], after[key], sub, out);
    }
    return;
  }

  out.push({ path: path === '' ? '(root)' : path, op: 'set', before: brief(before), after: brief(after) });
}

/** What changed from `before` to `after`, in document order, capped so a log entry stays small. */
export function diffJson(before: unknown, after: unknown): DiffResult {
  const all: Change[] = [];
  walk(before as Json, after as Json, '', all);
  return { changes: all.slice(0, MAX_CHANGES), truncated: Math.max(0, all.length - MAX_CHANGES) };
}

/** One line per change, for terminals and the README transcript. */
export function formatChange(change: Change): string {
  const show = (v: unknown): string => (typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v));
  switch (change.op) {
    case 'set':
      return `${change.path}: ${show(change.before)} -> ${show(change.after)}`;
    case 'add':
      return `+ ${change.path} = ${show(change.after)}`;
    case 'remove':
      return `- ${change.path}`;
    case 'reorder':
      return `${change.path} order: ${(change.before as string[]).join(',')} -> ${(change.after as string[]).join(',')}`;
  }
}
