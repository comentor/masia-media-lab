/** A scripted stand-in for the Anthropic client: no network, no key. Each turn is one canned model message. */
import type { AgentClient, StreamParams, StreamLike } from '../src/llm/loop';

export interface ScriptedTurn {
  text?: string;
  calls?: Array<{ name: string; input: unknown }>;
  stopReason?: string;
}

export interface Scripted extends AgentClient {
  requests: StreamParams[];
}

export function scripted(turns: ScriptedTurn[]): Scripted {
  const requests: StreamParams[] = [];
  let turn = 0;
  return {
    requests,
    beta: {
      messages: {
        stream(params): StreamLike {
          requests.push(structuredClone({ ...params, tools: undefined }) as StreamParams);
          const spec = turns[Math.min(turn, turns.length - 1)]!;
          const index = turn++;
          const listeners: Array<(delta: string) => void> = [];
          const stream: StreamLike = {
            on(_event, listener) {
              listeners.push(listener);
              return stream;
            },
            async finalMessage() {
              if (spec.text) for (const l of listeners) l(spec.text);
              const content: unknown[] = [];
              if (spec.text) content.push({ type: 'text', text: spec.text });
              (spec.calls ?? []).forEach((c, i) => content.push({ type: 'tool_use', id: `toolu_${index}_${i}`, name: c.name, input: c.input }));
              const stop = spec.stopReason ?? ((spec.calls ?? []).length > 0 ? 'tool_use' : 'end_turn');
              return { id: `msg_${index}`, type: 'message', role: 'assistant', model: 'fake', content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 20 } } as never;
            },
          };
          return stream;
        },
      },
    },
  };
}
