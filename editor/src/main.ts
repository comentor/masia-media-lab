/**
 * `pnpm --filter @mml/editor dev` (Vite middleware, hot reload) and `... start` (the built page).
 * Loads editor/.env when it exists, opens the working film, starts the server on the loopback interface.
 */
import Anthropic from '@anthropic-ai/sdk';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_DIR, demoSpec, openStore, resolveDemo, resolveSpecPath } from './config';
import { DEFAULT_MODEL } from './llm/loop';
import { createEditorServer, type AgentConfig } from './server';

async function main(): Promise<void> {
  const envFile = join(PACKAGE_DIR, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const dev = process.argv.includes('--dev');
  const args = process.argv.slice(2);
  const demo = resolveDemo(args, process.env);
  const store = await openStore(resolveSpecPath(args, process.env), demo);
  const key = process.env['ANTHROPIC_API_KEY'];
  const agent: AgentConfig | null = key ? { client: new Anthropic({ apiKey: key }), model: process.env['MML_EDITOR_MODEL'] ?? DEFAULT_MODEL } : null;
  const port = Number(process.env['PORT'] ?? 4310);

  let fallback;
  if (dev) {
    const { createServer: createVite } = await import('vite');
    const vite = await createVite({ root: join(PACKAGE_DIR, 'app'), configFile: join(PACKAGE_DIR, 'vite.config.ts'), server: { middlewareMode: true }, appType: 'spa' });
    fallback = vite.middlewares;
  }
  const server = await createEditorServer({ store, agent, port, reseed: () => demoSpec(demo, store.path), ...(dev ? { fallback } : { staticDir: join(PACKAGE_DIR, 'dist') }) });
  console.log(`Media editor (experimental) at ${server.url}`);
  console.log(`Film file: ${store.path}`);
  console.log(agent ? `Prompt box: on (${agent.model})` : 'Prompt box: off (no ANTHROPIC_API_KEY). The MCP server and the tools work without it.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
