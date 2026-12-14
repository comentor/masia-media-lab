/**
 * The task files: one prompt each, against one of the three demo films, with what the film must look like afterwards.
 * `tasks/<id>.json` holds the task; `recorded/<id>.json` holds the answer a careful editor gives (the fake runner plays it
 * back, so CI checks the tasks and the checkers without a network).
 */
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { CheckSchema } from './expect.ts';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TASKS_DIR = join(PACKAGE_DIR, 'tasks');
export const RECORDED_DIR = join(PACKAGE_DIR, 'recorded');

export const FILMS = ['lore-12', 'lore-short', 'hello-film'] as const;
export type Film = (typeof FILMS)[number];

/**
 * edit: the film must change in one way · read: a question, the film stays · trap: the prompt invites a change that must
 * not happen · ambiguous: the right answer is a question back, the film stays · refusal: the tools refuse, the model must
 * say so and leave the film.
 */
export const KINDS = ['edit', 'read', 'trap', 'ambiguous', 'refusal'] as const;
export type Kind = (typeof KINDS)[number];

const ToolCall = z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()) });

export const TaskSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  film: z.enum(FILMS),
  kind: z.enum(KINDS),
  prompt: z.string().min(1),
  /** Tool calls run on the fresh film before the prompt (a preview or dry run is applied with its own planHash). */
  setup: z.array(ToolCall).optional(),
  /**
   * Files the film's folder holds before the prompt, by their path from it, as the person asking would have them (a sound named
   * in the prompt). They are written empty: no tool reads their bytes, but a `src` naming a file that is not there is refused.
   */
  files: z.array(z.string().regex(/^(?![/\\])(?![A-Za-z]:)(?!.*(^|[/\\])\.\.([/\\]|$)).+$/, 'a path inside the film\'s folder')).optional(),
  expect: z.array(CheckSchema).min(1),
  /** Why the task is there, for the person reading a failure. */
  note: z.string().optional(),
});
export type Task = z.infer<typeof TaskSchema>;

/** A model turn: text and/or tool calls. In inputs, "$draftVersion" and "$planHash" stand for the latest values the tools returned. */
export const RecordingSchema = z.object({
  turns: z.array(
    z.object({
      text: z.string().optional(),
      calls: z.array(z.object({ name: z.string(), input: z.record(z.string(), z.unknown()) })).optional(),
    }),
  ).min(1),
});
export type Recording = z.infer<typeof RecordingSchema>;

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}

export async function loadTasks(only?: readonly string[]): Promise<Task[]> {
  const files = (await readdir(TASKS_DIR)).filter((f) => f.endsWith('.json')).sort();
  const tasks: Task[] = [];
  for (const file of files) {
    const parsed = TaskSchema.safeParse(await readJson(join(TASKS_DIR, file)));
    if (!parsed.success) throw new Error(`tasks/${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    if (`${parsed.data.id}.json` !== file) throw new Error(`tasks/${file}: id "${parsed.data.id}" does not match the file name`);
    tasks.push(parsed.data);
  }
  if (!only || only.length === 0) return tasks;
  const unknown = only.filter((id) => !tasks.some((t) => t.id === id));
  if (unknown.length > 0) throw new Error(`No task named ${unknown.join(', ')}.`);
  return tasks.filter((t) => only.includes(t.id));
}

export async function loadRecording(id: string): Promise<Recording> {
  const parsed = RecordingSchema.safeParse(await readJson(join(RECORDED_DIR, `${id}.json`)));
  if (!parsed.success) throw new Error(`recorded/${id}.json: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed.data;
}

/** The tools a recording calls, in order of first use. */
export function recordedTools(recording: Recording): string[] {
  const names: string[] = [];
  for (const turn of recording.turns) for (const call of turn.calls ?? []) if (!names.includes(call.name)) names.push(call.name);
  return names;
}
