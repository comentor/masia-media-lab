/**
 * The recorded runner: no network, no key. The editor's own API loop runs against a stand-in client that answers each
 * turn from `recorded/<task>.json`, so CI drives every task through the same loop, tools and checkers a live run uses.
 *
 * The stand-in keeps no state: the turn it answers is the number of assistant messages already in the request, and the
 * placeholders "$draftVersion" and "$planHash" in a recorded input become the latest values the tools answered with.
 */
import type { AgentClient, StreamLike, StreamParams } from '@masia-media-lab/editor/src/llm/loop.ts';
import { apiRunner } from '@masia-media-lab/editor/src/llm/runner.ts';
import { REGISTRY } from '@masia-media-lab/studio-tools';
import { loadRecording, type Recording } from '../tasks.ts';
import type { EvalRunner } from './types.ts';

type Block = { type?: string; content?: unknown };

/** The latest draftVersion and planHash in the tool answers so far. */
export function latestValues(messages: StreamParams['messages']): { draftVersion?: number; planHash?: string } {
  const out: { draftVersion?: number; planHash?: string } = {};
  for (const message of messages) {
    if (message.role !== 'user' || !Array.isArray(message.content)) continue;
    for (const block of message.content as Block[]) {
      if (block.type !== 'tool_result' || typeof block.content !== 'string') continue;
      try {
        const result = JSON.parse(block.content) as Record<string, unknown>;
        if (typeof result['draftVersion'] === 'number') out.draftVersion = result['draftVersion'];
        if (typeof result['planHash'] === 'string') out.planHash = result['planHash'];
      } catch {
        // not a JSON answer: nothing to take from it
      }
    }
  }
  return out;
}

function fill(value: unknown, values: { draftVersion?: number; planHash?: string }): unknown {
  if (value === '$draftVersion') return values.draftVersion ?? 0;
  if (value === '$planHash') return values.planHash ?? '';
  if (Array.isArray(value)) return value.map((v) => fill(v, values));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, values)]));
  return value;
}

export function recordedClient(recording: Recording): AgentClient {
  return {
    beta: {
      messages: {
        stream(params: StreamParams): StreamLike {
          const index = params.messages.filter((m) => m.role === 'assistant').length;
          const turn = recording.turns[Math.min(index, recording.turns.length - 1)]!;
          const values = latestValues(params.messages);
          const listeners: Array<(delta: string) => void> = [];
          const stream: StreamLike = {
            on(_event, listener) {
              listeners.push(listener);
              return stream;
            },
            async finalMessage() {
              const content: unknown[] = [];
              if (turn.text) {
                for (const l of listeners) l(turn.text);
                content.push({ type: 'text', text: turn.text });
              }
              (turn.calls ?? []).forEach((c, i) => content.push({ type: 'tool_use', id: `toolu_${index}_${i}`, name: c.name, input: fill(c.input, values) }));
              const stop = (turn.calls ?? []).length > 0 ? 'tool_use' : 'end_turn';
              return { id: `msg_${index}`, type: 'message', role: 'assistant', model: 'recorded', content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } as never;
            },
          };
          return stream;
        },
      },
    },
  };
}

/** `play` replaces the recorded answer of a task (tests use it to play a careless editor). */
export function fakeRunner(play?: (id: string) => Recording | undefined): EvalRunner {
  return {
    name: 'fake',
    model: 'recorded',
    async open(copy) {
      const recording = play?.(copy.id) ?? (await loadRecording(copy.id));
      return {
        runner: apiRunner({ client: recordedClient(recording), model: 'recorded', registry: REGISTRY, store: copy.store }),
        finish: async () => ({}),
      };
    },
  };
}
