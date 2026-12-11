/**
 * What the prompt box needs from whoever answers it: take a prompt, stream run events, honour a stop. Two implementations:
 * the API loop (`apiRunner`, here) and Claude Code over MCP (`cliRunner`, in claude-cli.ts). The server holds one of them.
 */
import type { FilmStore, Registry } from '@masia-media-lab/studio-tools';
import { runPrompt, type AgentClient, type RunEvent } from './loop';

export interface PromptRunInput {
  prompt: string;
  runId: string;
  onEvent: (event: RunEvent) => void;
  signal: AbortSignal;
}

export interface PromptRunner {
  /** `api`: the editor's own loop on an API key. `cli`: Claude Code on the person's sign-in. */
  readonly mode: 'api' | 'cli';
  /** Who answers, as the page names it. */
  readonly label: string;
  /** Run one prompt to its end; never throws (a failure is a run event). */
  run(input: PromptRunInput): Promise<void>;
  /** Drop the conversation so far: the next prompt starts a fresh one. Called when the demo film is put back. */
  forget?(): Promise<void>;
  close?(): Promise<void>;
}

export function apiRunner(opts: { client: AgentClient; model: string; registry: Registry; store: FilmStore }): PromptRunner {
  return {
    mode: 'api',
    label: opts.model,
    run: ({ prompt, runId, onEvent, signal }) =>
      runPrompt({ client: opts.client, model: opts.model, prompt, registry: opts.registry, store: opts.store, runId, onEvent, signal }),
  };
}
