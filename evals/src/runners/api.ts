/**
 * The API runner: the editor's prompt loop on the real client (credentials as the SDK finds them: ANTHROPIC_API_KEY or a
 * Console sign-in). Tokens come from the loop's own `done` event; the price is computed from the public per-token rates.
 */
import Anthropic from '@anthropic-ai/sdk';
import { apiRunner } from '@masia-media-lab/editor/src/llm/runner.ts';
import { REGISTRY } from '@masia-media-lab/studio-tools';
import type { EvalRunner } from './types.ts';

export function apiEvalRunner(model: string): EvalRunner {
  const client = new Anthropic();
  return {
    name: 'api',
    model,
    async open(copy) {
      return {
        runner: apiRunner({ client, model, registry: REGISTRY, store: copy.store }),
        finish: async () => ({}),
      };
    },
  };
}
