/** What the run loop needs from a runner: a prompt box (the editor's own `PromptRunner`) per task, and what it cost. */
import type { PromptRunner } from '@masia-media-lab/editor/src/llm/runner.ts';
import type { FilmStore } from '@masia-media-lab/studio-tools';
import type { Film } from '../tasks.ts';

export const RUNNERS = ['fake', 'claude-cli', 'api'] as const;
export type RunnerName = (typeof RUNNERS)[number];

export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface SessionStats {
  /** The model that answered, when the runner knows it better than its own setting (Claude Code reports it). */
  model?: string;
  tokens?: Tokens;
  costUsd?: number;
}

export interface FilmCopy {
  id: string;
  film: Film;
  /** The film file this task edits. */
  path: string;
  store: FilmStore;
  /** The task's own folder, for anything else the runner keeps. */
  dir: string;
}

export interface TaskSession {
  runner: PromptRunner;
  /** Called once the prompt is done (or failed): what the run events do not carry. Also cleans up. */
  finish(): Promise<SessionStats>;
}

export interface EvalRunner {
  readonly name: RunnerName;
  readonly model: string;
  open(copy: FilmCopy): Promise<TaskSession>;
}

/** Claude's public per-token prices, $ per million tokens, for the models this eval names. */
export const PRICES: Readonly<Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export function priceOf(model: string, t: Tokens): number | undefined {
  const p = PRICES[model];
  if (!p) return undefined;
  return (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite) / 1e6;
}
