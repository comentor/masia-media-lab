/**
 * One eval run: every task on a fresh copy of its film, through the editor's own prompt box (`PromptRunner`), then the
 * task's checks over the film file the run left behind.
 */
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { RunEvent } from '@masia-media-lab/editor/src/llm/loop.ts';
import { seedDemo } from '@masia-media-lab/editor/src/config.ts';
import { registerFlightWorlds } from '@masia-media-lab/editor/src/flight.ts';
import type { FilmSpec } from '@masia-media-lab/spec';
import { callTool, REGISTRY, type FilmStore } from '@masia-media-lab/studio-tools';
import { JsonFileStore } from '@masia-media-lab/studio-tools/json-file-store';
import { runChecks, type CheckResult } from './expect.ts';
import { priceOf, type EvalRunner, type Tokens } from './runners/types.ts';
import type { Film, Kind, Task } from './tasks.ts';

export interface CallRecord {
  name: string;
  input: unknown;
  /** null: the call never got an answer (the run ended first). */
  ok: boolean | null;
  message: string;
}

export interface TaskResult {
  id: string;
  film: Film;
  kind: Kind;
  prompt: string;
  /** false when the run stopped before this task (a usage limit): the task has no verdict. */
  ran: boolean;
  pass: boolean;
  reason: string;
  checks: CheckResult[];
  calls: CallRecord[];
  answer: string;
  tokens: Tokens | null;
  costUsd: number | null;
  ms: number;
  turns: number;
  stopReason: string;
  model: string;
  error?: string;
}

export interface RunOptions {
  runner: EvalRunner;
  tasks: readonly Task[];
  /** Where the film copies go: one folder per task. */
  workDir: string;
  /** How many tasks run at once. */
  jobs?: number;
  onTask?: (result: TaskResult, index: number, total: number) => void;
}

export interface RunOutcome {
  results: TaskResult[];
  /** Why the run stopped before the last task, if it did. */
  stoppedEarly: string | null;
}

/** The answers a run may not go on after: the account is out of its allowance, more tasks would only fail the same way. */
export const LIMIT = /usage limit|rate limit|hit your limit|limit reached|limit will reset|quota|credit balance|\b429\b/i;

/** Seed each film once per run (the full film copies its stills next to it), then give every task a copy of the JSON. */
async function seeds(workDir: string, films: Iterable<Film>): Promise<Map<Film, string>> {
  const out = new Map<Film, string>();
  for (const film of new Set(films)) {
    const path = join(workDir, '_films', film, 'film.json');
    await seedDemo(film, path);
    out.set(film, path);
  }
  return out;
}

/** Put the files a task names (`files`) into the film's folder, empty, before its setup and its prompt. */
export async function placeFiles(filmDir: string, files: readonly string[] = []): Promise<void> {
  for (const file of files) {
    await mkdir(dirname(join(filmDir, file)), { recursive: true });
    await writeFile(join(filmDir, file), '');
  }
}

/** Run a task's setup calls; a preview or dry run is applied with the planHash it returned. */
export async function applySetup(store: FilmStore, steps: NonNullable<Task['setup']>): Promise<void> {
  registerFlightWorlds();
  for (const step of steps) {
    let { result } = await callTool(REGISTRY, step.tool, step.args, { store, actor: 'eval-setup' });
    if (result.success && typeof result['planHash'] === 'string' && (result['preview'] === true || result['dryRun'] === true)) {
      const args = { ...step.args, planHash: result['planHash'], ...(result['preview'] === true ? { apply: true } : {}) };
      ({ result } = await callTool(REGISTRY, step.tool, args, { store, actor: 'eval-setup' }));
    }
    if (!result.success) throw new Error(`setup ${step.tool} was refused: ${result.message}`);
  }
}

function sumTokens(a: Tokens | null, b: Tokens): Tokens {
  if (!a) return b;
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite };
}

export async function runTask(task: Task, runner: EvalRunner, workDir: string, seed: string): Promise<TaskResult> {
  const dir = join(workDir, task.id);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const path = join(dir, 'film.json');
  await copyFile(seed, path);
  await placeFiles(dir, task.files);
  const store = new JsonFileStore(path);
  await applySetup(store, task.setup ?? []);
  const before: FilmSpec = (await store.read()).spec;

  const calls: CallRecord[] = [];
  const byId = new Map<string, CallRecord>();
  let answer = '';
  let lastText = '';
  let turns = 0;
  let stopReason = '';
  let tokens: Tokens | null = null;
  let costUsd: number | null = null;
  let error: string | undefined;

  const onEvent = (event: RunEvent): void => {
    switch (event.type) {
      case 'text':
        lastText += event.delta;
        break;
      case 'tool_call': {
        if (lastText.trim() !== '') answer = lastText;
        lastText = '';
        const call: CallRecord = { name: event.name, input: event.input, ok: null, message: '' };
        calls.push(call);
        byId.set(event.id, call);
        break;
      }
      case 'tool_result': {
        const call = byId.get(event.id);
        if (call) {
          call.ok = event.ok;
          call.message = event.message.length > 600 ? `${event.message.slice(0, 600)}…` : event.message;
        }
        break;
      }
      case 'done':
        turns = event.turns;
        stopReason = event.stopReason;
        if (event.usage.input + event.usage.output > 0) tokens = sumTokens(tokens, { input: event.usage.input, output: event.usage.output, cacheRead: 0, cacheWrite: 0 });
        if (event.costUsd !== undefined) costUsd = event.costUsd;
        break;
      case 'error':
        error = error ? `${error} ${event.message}` : event.message;
        break;
      case 'start':
        break;
    }
  };

  const started = Date.now();
  const session = await runner.open({ id: task.id, film: task.film, path, store, dir });
  let model = runner.model;
  try {
    await session.runner.run({ prompt: task.prompt, runId: task.id, onEvent, signal: new AbortController().signal });
  } finally {
    const stats = await session.finish();
    if (stats.model) model = stats.model;
    if (stats.tokens) tokens = stats.tokens;
    if (stats.costUsd !== undefined) costUsd = stats.costUsd;
  }
  const ms = Date.now() - started;
  if (lastText.trim() !== '') answer = lastText;
  if (costUsd === null && tokens) costUsd = priceOf(model, tokens) ?? null;

  const after: FilmSpec = (await store.read()).spec;
  const verdict = runChecks(task.expect, { before, after, answer });
  const failedRun = error !== undefined && stopReason === 'error';
  return {
    id: task.id,
    film: task.film,
    kind: task.kind,
    prompt: task.prompt,
    ran: true,
    pass: verdict.pass && !failedRun,
    reason: failedRun ? `the run failed: ${error}` : verdict.reason,
    checks: verdict.checks,
    calls,
    answer: answer.trim(),
    tokens,
    costUsd,
    ms,
    turns,
    stopReason,
    model,
    ...(error !== undefined ? { error } : {}),
  };
}

function notRun(task: Task, why: string, model: string): TaskResult {
  return {
    id: task.id, film: task.film, kind: task.kind, prompt: task.prompt, ran: false, pass: false, reason: why, checks: [], calls: [],
    answer: '', tokens: null, costUsd: null, ms: 0, turns: 0, stopReason: 'not-run', model,
  };
}

export async function runAll(opts: RunOptions): Promise<RunOutcome> {
  // the flight tools check a path against the island's and the city's ground, as they do in the editor
  registerFlightWorlds();
  const { runner, tasks, workDir } = opts;
  await mkdir(workDir, { recursive: true });
  const seeded = await seeds(workDir, tasks.map((t) => t.film));
  const results: Array<TaskResult | undefined> = new Array(tasks.length);
  let stoppedEarly: string | null = null;
  let next = 0;
  let finished = 0;

  const worker = async (): Promise<void> => {
    while (stoppedEarly === null && next < tasks.length) {
      const index = next++;
      const task = tasks[index]!;
      const result = await runTask(task, runner, workDir, seeded.get(task.film)!);
      results[index] = result;
      opts.onTask?.(result, ++finished, tasks.length);
      if (result.error && LIMIT.test(result.error)) stoppedEarly = `stopped after ${task.id}: ${result.error}`;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.jobs ?? 1) }, worker));
  return {
    results: tasks.map((t, i) => results[i] ?? notRun(t, stoppedEarly ?? 'not run', runner.model)),
    stoppedEarly,
  };
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}
