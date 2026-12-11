/**
 * What every write tool shares: read the draft, run one spec op on it, turn a refusal into an answer,
 * write the result, and say what changed in plain words.
 */
import { totalDurationMs, type Change as OpChange, type FilmSpec, type OpOk, type OpResult } from '@mml/spec';
import { Refusal, type ToolResult, type ToolRun } from './define';

const text = (v: unknown): string => {
  if (v === undefined) return '(none)';
  if (typeof v === 'string') return v;
  const json = JSON.stringify(v);
  return json.length > 80 ? `${json.slice(0, 77)}...` : json;
};

/** One spec change as one short sentence. The change log shows the structural diff next to it. */
export function describeChange(c: OpChange): string {
  const where = [c.sceneId, c.layerId].filter(Boolean).join('/');
  const head = c.kind.replace('.', ' ');
  const body = c.field !== undefined ? `${c.field}: ${text(c.from)} -> ${text(c.to)}` : c.note ?? '';
  return [head, where, body].filter((p) => p !== '').join(' ');
}

export const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** The common tail of every write answer. */
export function writeAnswer(message: string, after: FilmSpec, changes: OpChange[], extra: Record<string, unknown> = {}): ToolResult {
  return {
    success: true,
    message,
    draftVersion: after.draft.version,
    filmMs: totalDurationMs(after),
    changes: changes.map(describeChange),
    ...extra,
  };
}

/** A spec op that refused is an answer, not an exception. Same code and details, so a caller can branch on them. */
export function refuseWith(out: Exclude<OpResult, OpOk>): never {
  throw new Refusal(out.message, { code: out.code, ...(out.details ? { details: out.details } : {}) });
}

/**
 * Run one write op: open the draft (refused when `expectedDraftVersion` is stale), apply, write.
 * An op that changes nothing writes nothing and does not move the draft version.
 */
export async function runWrite(
  run: ToolRun,
  expectedDraftVersion: number | undefined,
  op: (spec: FilmSpec) => OpResult,
  say: (changes: OpChange[], after: FilmSpec) => string,
  nothing = 'Nothing to change: the film already looks like that.',
): Promise<ToolResult> {
  const before = await run.open(expectedDraftVersion);
  const out = op(before);
  if (!out.ok) refuseWith(out);
  if (out.changes.length === 0) {
    return { success: true, message: nothing, draftVersion: before.draft.version, filmMs: totalDurationMs(before), changes: [] };
  }
  const after = await run.commit(before, out.spec);
  return writeAnswer(say(out.changes, after), after, out.changes);
}
