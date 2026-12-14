/**
 * What every write tool shares: read the draft, run one spec op on it, turn a refusal into an answer,
 * write the result, and say what changed in plain words.
 */
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { planHashOf, totalDurationMs, type Change as OpChange, type FilmSpec, type OpOk, type OpResult, type PlanResult } from '@masia-media-lab/spec';
import { Refusal, type ToolResult, type ToolRun } from './define.ts';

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

/**
 * A `src` path is read from the film file's folder, so it has to be there when it goes into the film: a missing one
 * would only show up later, as a silent hole in the mix. A URL (https:, data:, ...) is not checked, and neither is
 * anything in a store that serves no folder.
 */
export async function refuseMissingSrc(run: ToolRun, src: string | undefined): Promise<void> {
  const dir = run.store.mediaDir;
  if (src === undefined || dir === null || /^[a-z][a-z0-9+.-]+:/i.test(src)) return;
  try {
    await access(resolve(dir, src));
  } catch {
    throw new Refusal(
      `There is no file at ${src}. A src is read from the folder of the film file; put the file there first, or give its URL.`,
      { code: 'FILE_MISSING', details: { src } },
    );
  }
}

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

/**
 * The plan gate for an op the spec package plans itself (split, renumber, relay): no `planHash` = a dry run that
 * writes nothing and hands back the plan and its hash; with the hash = apply, and the op re-checks it against the
 * film as it is now (a refusal comes back as an answer: PLAN_REQUIRED, PLAN_STALE).
 */
export async function runPlanned<P>(
  run: ToolRun,
  args: { expectedDraftVersion?: number | undefined; planHash?: string | undefined },
  steps: {
    plan: (spec: FilmSpec) => PlanResult<P>;
    apply: (spec: FilmSpec, planHash: string) => OpResult;
    /** The dry run in plain words: what would happen, in one to three sentences. */
    describe: (plan: P, spec: FilmSpec) => string;
    say: (changes: OpChange[], after: FilmSpec) => string;
    nothing: string;
  },
): Promise<ToolResult> {
  const { planHash } = args;
  if (planHash === undefined) {
    const spec = await run.open(args.expectedDraftVersion);
    const planned = steps.plan(spec);
    if (!planned.ok) refuseWith(planned);
    return {
      success: true,
      dryRun: true,
      message: `${steps.describe(planned.plan, spec)} Nothing was changed. To apply, call this tool again with the same arguments and planHash.`,
      draftVersion: planned.draftVersion,
      planHash: planned.planHash,
      plan: planned.plan,
    };
  }
  return runWrite(run, args.expectedDraftVersion, (spec) => steps.apply(spec, planHash), steps.say, steps.nothing);
}

/**
 * The preview gate for an op that has no plan of its own (retime, camera set, bed set): run the op on a copy of the
 * draft and show what it would change; with `apply: true` and the planHash of that preview, write it. The hash covers
 * the tool, its arguments, the changes and the whole film, so a preview is good for exactly the film it was made on.
 */
export async function runPreviewed(
  run: ToolRun,
  tool: string,
  args: { expectedDraftVersion?: number | undefined; apply?: boolean | undefined; planHash?: string | undefined },
  /** The op's own arguments: what the hash covers. */
  opArgs: unknown,
  op: (spec: FilmSpec) => OpResult,
  say: (changes: OpChange[], after: FilmSpec) => string,
  nothing: string,
  /** More to say about what the change does, as fields of the answer (the preview and the written answer alike). */
  extra?: (before: FilmSpec, after: FilmSpec) => Record<string, unknown>,
): Promise<ToolResult> {
  const before = await run.open(args.expectedDraftVersion);
  const out = op(before);
  if (!out.ok) refuseWith(out);
  if (out.changes.length === 0) {
    return { success: true, message: nothing, draftVersion: before.draft.version, filmMs: totalDurationMs(before), changes: [] };
  }
  const more = extra ? extra(before, out.spec) : {};
  const planHash = planHashOf(tool, opArgs, out.changes, before);
  if (args.apply !== true) {
    return {
      success: true,
      preview: true,
      message: `Preview, nothing was changed. This would: ${out.changes.map(describeChange).join('; ')}. The film would be ${seconds(totalDurationMs(out.spec))} long. To apply, call ${tool} again with the same arguments, apply: true and this planHash.`,
      draftVersion: before.draft.version,
      filmMs: totalDurationMs(out.spec),
      planHash,
      changes: out.changes.map(describeChange),
      ...more,
    };
  }
  if (args.planHash === undefined) {
    throw new Refusal(`${tool} writes only against a preview: call it once without apply, check the preview, then repeat with apply: true and the planHash it returned.`, { code: 'PLAN_REQUIRED' });
  }
  if (args.planHash !== planHash) {
    throw new Refusal(`The preview no longer matches the film (it changed after the preview, or the arguments differ). Preview again and check the new one.`, {
      code: 'PLAN_STALE',
      details: { given: args.planHash, current: planHash },
    });
  }
  const after = await run.commit(before, out.spec);
  return writeAnswer(say(out.changes, after), after, out.changes, more);
}
