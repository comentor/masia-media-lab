/**
 * The API runner: the editor's prompt loop on the real client. Its key is the one the editor's prompt box would use: ANTHROPIC_API_KEY
 * when it is set, else the one saved in the editor's Keys panel (the keys package), handed to the client in this process; with
 * neither, the credentials the SDK finds itself (ANTHROPIC_AUTH_TOKEN or a Console sign-in). Tokens come from the loop's own `done`
 * event; the price is computed from the public per-token rates.
 */
import Anthropic from '@anthropic-ai/sdk';
import { apiRunner } from '@masia-media-lab/editor/src/llm/runner.ts';
import { resolveKey } from '@masia-media-lab/keys';
import { REGISTRY } from '@masia-media-lab/studio-tools';
import type { EvalRunner } from './types.ts';

/** The client the runner talks through: on the Anthropic key in use (the environment's, else the saved one), or the SDK's own lookup. */
export async function evalClient(env: Readonly<Record<string, string | undefined>> = process.env): Promise<Anthropic> {
  const found = await resolveKey('ANTHROPIC_API_KEY', env);
  return found ? new Anthropic({ apiKey: found.value }) : new Anthropic();
}

export function apiEvalRunner(model: string, env: Readonly<Record<string, string | undefined>> = process.env): EvalRunner {
  // looked up once, at the first task: a keys file that cannot be read fails that task with the file's problem, not the start
  let client: Promise<Anthropic> | undefined;
  return {
    name: 'api',
    model,
    async open(copy) {
      client ??= evalClient(env);
      return {
        runner: apiRunner({ client: await client, model, registry: REGISTRY, store: copy.store }),
        finish: async () => ({}),
      };
    },
  };
}
