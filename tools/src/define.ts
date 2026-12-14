/**
 * The shape of one studio tool and the one place a tool call is run, logged and turned into an answer.
 *
 * Same contract as the production studio tools this set mirrors: a name, a terse description (at most 600 characters, the
 * tool list is paid for by every turn), a zod schema, and a handler that answers in plain English plus a few structured
 * fields. A refusal is an answer (`success: false`), never a thrown error: a caller, human or model, should read it and adapt.
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { FilmSpec } from '@masia-media-lab/spec';
import { diffJson } from './diff.ts';
import { StaleDraftError, StoreBusyError, type FilmStore, type LogEntry, type LogMode } from './film-store.ts';

export const MAX_DESCRIPTION_CHARS = 600;

export interface ToolResult {
  success: boolean;
  message: string;
  [key: string]: unknown;
}

/** Thrown inside a handler to answer with a plain refusal. */
export class Refusal extends Error {
  constructor(
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** What a handler gets besides its arguments: the draft in, the draft out. */
export interface ToolRun {
  readonly store: FilmStore;
  readonly actor: string;
  /** Read the draft. When the caller named the version it worked from, refuse if the draft has moved on. */
  open(expectedDraftVersion?: number): Promise<FilmSpec>;
  /** Write `after` (made from `before`, which `open` returned); refuses if the file changed in between. */
  commit(before: FilmSpec, after: FilmSpec): Promise<FilmSpec>;
}

export interface ToolDef<S extends z.ZodObject = z.ZodObject> {
  readonly name: string;
  /**
   * One plain sentence for a person reading the catalogue (the table in `tools/README.md` is made from it). Not sent to a model:
   * a model reads `description`. Every tool of `REGISTRY` has one; a tool of your own may leave it out.
   */
  readonly summary?: string;
  readonly description: string;
  readonly schema: S;
  /** A tool that can change the film (some only preview unless told to apply). Reads are `false`. */
  readonly write: boolean;
  run(args: z.infer<S>, run: ToolRun): Promise<ToolResult>;
}

export function defineTool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef<S> {
  if (def.description.length > MAX_DESCRIPTION_CHARS) {
    throw new Error(`${def.name}: description is ${def.description.length} characters, the limit is ${MAX_DESCRIPTION_CHARS}.`);
  }
  return def;
}

/** Shared argument: the draft version the caller last read. Optional, so a one-shot edit needs no read first. */
export const expectedDraftVersionArg = z
  .number()
  .optional()
  .describe('Draft version you last read; the edit is refused if the film moved on');

export interface CallContext {
  store: FilmStore;
  actor: string;
  /** Free-form label of the caller (the MCP client's own name). */
  client?: string;
  runId?: string;
  now?: () => Date;
}

export interface CallOutcome {
  result: ToolResult;
  entry: LogEntry;
  /** Why the change-log line could not be stored (the answer says so too); absent when it was written. */
  logError?: string;
}

export interface Registry {
  readonly tools: readonly ToolDef<z.ZodObject>[];
  get(name: string): ToolDef<z.ZodObject> | undefined;
}

export function makeRegistry(tools: readonly ToolDef<z.ZodObject>[]): Registry {
  const byName = new Map(tools.map((t) => [t.name, t]));
  if (byName.size !== tools.length) throw new Error('Two tools share a name.');
  return { tools, get: (name) => byName.get(name) };
}

function issuesOf(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.length > 0 ? `${i.path.join('.')}: ` : ''}${i.message}`).join('; ');
}

function logId(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
}

/** Run one tool call: validate, run, turn every failure into a refusal, write a change-log entry, return both. */
export async function callTool(registry: Registry, name: string, rawArgs: unknown, ctx: CallContext): Promise<CallOutcome> {
  const now = ctx.now ?? ((): Date => new Date());
  const tool = registry.get(name);
  let committed: { before: FilmSpec; after: FilmSpec } | undefined;
  let startedVersion = -1;
  let result: ToolResult;

  if (!tool) {
    result = { success: false, message: `There is no tool named "${name}". Tools: ${registry.tools.map((t) => t.name).join(', ')}.` };
  } else {
    const parsed = tool.schema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      result = { success: false, message: `Bad arguments for ${name}: ${issuesOf(parsed.error)}. Nothing was changed.` };
    } else {
      const run: ToolRun = {
        store: ctx.store,
        actor: ctx.actor,
        async open(expected) {
          const { spec } = await ctx.store.read();
          startedVersion = spec.draft.version;
          if (expected !== undefined && expected !== spec.draft.version) throw new StaleDraftError(expected, spec.draft.version);
          return spec;
        },
        async commit(before, after) {
          await ctx.store.write(after, before.draft.version);
          committed = { before, after };
          return after;
        },
      };
      try {
        result = await tool.run(parsed.data, run);
      } catch (err) {
        result = refusalOf(err, name);
      }
    }
  }

  const diff = committed ? diffJson(committed.before, committed.after) : { changes: [], truncated: 0 };
  const from = committed?.before.draft.version ?? startedVersion;
  const mode: LogMode = !result.success ? 'refused' : committed ? 'write' : result['dryRun'] === true || result['preview'] === true ? 'preview' : 'read';
  const entry: LogEntry = {
    id: logId(),
    at: now().toISOString(),
    actor: ctx.actor,
    ...(ctx.client !== undefined ? { client: ctx.client } : {}),
    ...(ctx.runId !== undefined ? { runId: ctx.runId } : {}),
    tool: name,
    args: rawArgs ?? {},
    mode,
    message: result.message,
    version: { from, to: committed?.after.draft.version ?? from },
    changes: diff.changes,
    truncated: diff.truncated,
  };
  // A log line that is lost without a word is a change nobody can trace: say it, in the answer and in the outcome.
  const logError = await ctx.store.appendLog(entry).then(
    () => undefined,
    (err: unknown) => (err instanceof Error ? err.message : String(err)),
  );
  if (logError === undefined) return { result, entry };
  const saved = committed ? ' The change itself was saved.' : '';
  return { result: { ...result, message: `${result.message} (This call could not be written to the change log: ${logError}.${saved})` }, entry, logError };
}

function refusalOf(err: unknown, tool: string): ToolResult {
  if (err instanceof Refusal) return { success: false, message: err.message, ...err.extra };
  if (err instanceof StaleDraftError) {
    return {
      success: false,
      message: `The film changed while this was being done (it is at draft version ${err.actual}, this edit was made on version ${err.expected}) — nothing was changed. Read the scenes again and retry.`,
      draftVersion: err.actual,
      stale: true,
    };
  }
  if (err instanceof StoreBusyError) return { success: false, message: `${err.message} Nothing was changed; try again in a moment.` };
  const reason = err instanceof Error ? err.message : String(err);
  // Ops refuse with their own sentences (unknown scene, shorter than its voice ...): hand them on as they are.
  return { success: false, message: `${tool} did not work: ${reason}. Nothing was changed.` };
}

/** The answer as one JSON text: what a model reads as the tool result and what an MCP client shows. */
export function resultText(result: ToolResult): string {
  return JSON.stringify(result);
}
