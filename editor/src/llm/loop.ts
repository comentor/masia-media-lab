/**
 * The prompt box's loop: prompt -> model -> the studio tools -> the spec file, until the model stops asking for tools.
 *
 * A hand-written loop over `messages.stream` rather than the SDK's tool runner, on purpose: the page wants every step as it
 * happens (text deltas, a tool call before it runs, its answer after), and two writes must never run at once, because each
 * one moves the draft version the next one has to quote.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { callTool, resultText, type FilmStore, type Registry } from '@masia-media-lab/studio-tools';
import { SYSTEM_PROMPT } from './system-prompt';

type Client = Anthropic;
export type StreamParams = Parameters<Client['beta']['messages']['stream']>[0];
type Message = Anthropic.Beta.Messages.BetaMessage;
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type AssistantContent = Anthropic.Beta.Messages.BetaAssistantMessageParam['content'];
type ToolUse = Anthropic.Beta.Messages.BetaToolUseBlock;
type ToolResultBlock = Anthropic.Beta.Messages.BetaToolResultBlockParam;

/** The part of the SDK client the loop uses; tests pass a scripted stand-in, the server passes the real client. */
export interface StreamLike {
  on(event: 'text', listener: (delta: string) => void): StreamLike;
  finalMessage(): Promise<Message>;
}
export interface AgentClient {
  beta: { messages: { stream(params: StreamParams, options?: { signal?: AbortSignal }): StreamLike } };
}

export type RunEvent =
  | { type: 'start'; runId: string; prompt: string; model: string }
  | { type: 'text'; runId: string; delta: string }
  | { type: 'tool_call'; runId: string; id: string; name: string; input: unknown }
  | { type: 'tool_result'; runId: string; id: string; name: string; ok: boolean; message: string; entryId: string }
  | { type: 'done'; runId: string; stopReason: string; turns: number; usage: { input: number; output: number }; costUsd?: number }
  | { type: 'error'; runId: string; message: string };

export interface RunOptions {
  client: AgentClient;
  model: string;
  prompt: string;
  registry: Registry;
  store: FilmStore;
  runId: string;
  onEvent: (event: RunEvent) => void;
  signal?: AbortSignal;
  maxTurns?: number;
}

export const DEFAULT_MODEL = 'claude-opus-5-5';
export const MAX_TURNS = 14;

/** The tool list as the API wants it: name, description and the JSON schema of the zod schema, in a fixed order. */
export function toolParams(registry: Registry): Anthropic.Beta.Messages.BetaTool[] {
  return registry.tools.map((tool) => {
    const { $schema: _ignored, ...schema } = z.toJSONSchema(tool.schema, { target: 'draft-7' }) as Record<string, unknown>;
    return {
      name: tool.name,
      description: tool.description,
      input_schema: schema as Anthropic.Beta.Messages.BetaTool.InputSchema,
      // inputs stream as they are written; every input is validated by the tool's own schema before anything runs
      eager_input_streaming: true,
    };
  });
}

export async function runPrompt(opts: RunOptions): Promise<void> {
  const { client, model, registry, store, runId, onEvent, signal } = opts;
  const maxTurns = opts.maxTurns ?? MAX_TURNS;
  const tools = toolParams(registry);
  const messages: MessageParam[] = [{ role: 'user', content: opts.prompt }];
  const usage = { input: 0, output: 0 };
  onEvent({ type: 'start', runId, prompt: opts.prompt, model });

  try {
    for (let turn = 1; turn <= maxTurns; turn++) {
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: 16000,
          system: SYSTEM_PROMPT,
          tools,
          messages,
          output_config: { effort: 'medium' },
          // a safety decline on the model is retried server-side on the model's default fallback instead of ending the run
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        },
        signal ? { signal } : undefined,
      );
      stream.on('text', (delta) => onEvent({ type: 'text', runId, delta }));
      const message = await stream.finalMessage();
      usage.input += message.usage.input_tokens;
      usage.output += message.usage.output_tokens;

      if (message.stop_reason === 'refusal') return done('refusal', turn);
      // A tool input cut off at max_tokens parses as a valid partial object: never run it.
      if (message.stop_reason === 'max_tokens') {
        onEvent({ type: 'error', runId, message: 'The model ran out of output tokens in the middle of a step. Nothing from that step ran.' });
        return done('max_tokens', turn);
      }

      const calls = message.content.filter((b): b is ToolUse => b.type === 'tool_use');
      messages.push({ role: 'assistant', content: message.content as AssistantContent });
      if (calls.length === 0) return done(message.stop_reason ?? 'end_turn', turn);

      const results: ToolResultBlock[] = [];
      for (const call of calls) {
        onEvent({ type: 'tool_call', runId, id: call.id, name: call.name, input: call.input });
        const { result, entry } = await callTool(registry, call.name, call.input, { store, actor: 'llm', runId });
        onEvent({ type: 'tool_result', runId, id: call.id, name: call.name, ok: result.success, message: result.message, entryId: entry.id });
        results.push({ type: 'tool_result', tool_use_id: call.id, content: resultText(result), is_error: !result.success });
      }
      messages.push({ role: 'user', content: results });
    }
    onEvent({ type: 'error', runId, message: `Stopped after ${maxTurns} turns without finishing.` });
    done('max_turns', maxTurns);
  } catch (err) {
    onEvent({ type: 'error', runId, message: describeError(err) });
    done('error', 0);
  }

  function done(stopReason: string, turns: number): void {
    onEvent({ type: 'done', runId, stopReason, turns, usage });
  }
}

/** A short, plain sentence for an SDK failure: the page shows it as is. */
export function describeError(err: unknown): string {
  const status = typeof err === 'object' && err !== null && 'status' in err ? Number((err as { status: unknown }).status) : undefined;
  if (status === 401) return 'The API key was rejected (401). Check the Anthropic key: ⋯ → Keys on this page, or ANTHROPIC_API_KEY in the environment.';
  if (status === 429) return 'The API is rate limiting this key (429). Try again in a minute.';
  if (status === 400 && err instanceof Error && /credit balance/i.test(err.message)) return 'The account behind this key has no credits left.';
  if (err instanceof Error && err.name === 'AbortError') return 'The run was stopped.';
  return err instanceof Error ? err.message : String(err);
}
