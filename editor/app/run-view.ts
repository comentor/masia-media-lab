/** The prompt box's live run as the page shows it: the model's words and its tool calls, folded from the server's run events. */
import type { RunEvent } from '../src/llm/loop';

export type Step =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown; status: 'running' | 'ok' | 'refused'; message?: string };

export interface RunView {
  active: boolean;
  runId: string | null;
  prompt: string;
  steps: Step[];
  error: string | null;
  stopReason: string | null;
  /** Set when the run is over: how many model turns it took and, when the runner knows it, what it cost. */
  turns: number | null;
  costUsd: number | null;
}

export const IDLE_RUN: RunView = { active: false, runId: null, prompt: '', steps: [], error: null, stopReason: null, turns: null, costUsd: null };

export function reduceRun(view: RunView, event: RunEvent): RunView {
  switch (event.type) {
    case 'start':
      return { active: true, runId: event.runId, prompt: event.prompt, steps: [], error: null, stopReason: null, turns: null, costUsd: null };
    case 'text': {
      const last = view.steps[view.steps.length - 1];
      if (last?.kind === 'text') return { ...view, steps: [...view.steps.slice(0, -1), { kind: 'text', text: last.text + event.delta }] };
      return { ...view, steps: [...view.steps, { kind: 'text', text: event.delta }] };
    }
    case 'tool_call':
      return { ...view, steps: [...view.steps, { kind: 'tool', id: event.id, name: event.name, input: event.input, status: 'running' }] };
    case 'tool_result':
      return {
        ...view,
        steps: view.steps.map((s) =>
          s.kind === 'tool' && s.id === event.id ? { ...s, status: event.ok ? ('ok' as const) : ('refused' as const), message: event.message } : s,
        ),
      };
    case 'error':
      return { ...view, error: event.message };
    case 'done':
      return { ...view, active: false, stopReason: event.stopReason, turns: event.turns, costUsd: event.costUsd ?? null };
  }
}
