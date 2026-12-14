/**
 * `pnpm dev` (Vite middleware, hot reload) and `pnpm start` (the built page).
 * Loads editor/.env when it exists, opens the working film, picks who answers the prompt box, starts the server on the
 * loopback interface and opens the page.
 */
import Anthropic from '@anthropic-ai/sdk';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEMO_PROMPTS, NoFilmFileError, PACKAGE_DIR, demoSource, demoSpec, isDemoWorkingCopy, openStore, resolveDemo, resolveSpecPath } from './config';
import { attachDevPage, lateMiddleware } from './dev';
import { resolveFootage } from './footage-source';
import { ClaudeSession, cliRunner } from './llm/claude-cli';
import { DEFAULT_MODEL } from './llm/loop';
import { selectMode } from './llm/modes';
import { apiRunner, type PromptRunner } from './llm/runner';
import { openBrowser, shouldOpen } from './open-browser';
import { registerSceneEngines } from './engines';
import { createEditorServer } from './server';
import { REGISTRY } from '@masia-media-lab/studio-tools';

async function main(): Promise<void> {
  registerSceneEngines();
  const envFile = join(PACKAGE_DIR, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const dev = process.argv.includes('--dev');
  const args = process.argv.slice(2);
  const demo = resolveDemo(args, process.env);
  // the published cut's timings dress the demo's own copy only; a film file the person chose is opened as it is, or refused
  const ours = isDemoWorkingCopy(args, process.env);
  const footage = ours ? await resolveFootage(demo, process.env, { cacheDir: join(PACKAGE_DIR, '.work', 'footage'), log: console.log }) : null;
  const store = await openStore(resolveSpecPath(args, process.env), demo, footage, { seed: ours });

  const choice = selectMode(process.env);
  const model = process.env['MML_EDITOR_MODEL'];
  let runner: PromptRunner | null = null;
  if (choice.mode === 'api') {
    runner = apiRunner({ client: new Anthropic({ apiKey: process.env['ANTHROPIC_API_KEY'] as string }), model: model ?? DEFAULT_MODEL, registry: REGISTRY, store });
  } else if (choice.mode === 'cli' && choice.bin) {
    const session = new ClaudeSession({
      bin: choice.bin,
      mcp: { command: process.execPath, args: [join(PACKAGE_DIR, 'bin', 'mcp.mjs'), '--spec', store.path, '--demo', demo] },
      workDir: join(PACKAGE_DIR, '.work', 'claude-cli'),
      model,
    });
    runner = cliRunner(session);
  }

  const explicitPort = process.env['PORT'] !== undefined;
  const port = Number(process.env['PORT'] ?? 4310);
  // the dev page is handed in once the server listens: Vite's hot-reload socket goes on that server, on whatever port was free
  const late = dev ? lateMiddleware() : null;
  const server = await createEditorServer({
    store,
    agent: null,
    runner,
    ...(choice.help ? { offHelp: choice.help } : {}),
    suggestions: DEMO_PROMPTS[demo],
    port,
    portTries: explicitPort ? 1 : 10,
    // "reset demo" is offered on the demo's own working copy only, never over a film file the person chose
    ...(ours ? { reseed: () => demoSpec(demo, store.path, footage) } : {}),
    // a param reset puts back the demo's own value, whatever its working copy went through; a person's film: as it was at start
    ...(ours ? { base: await demoSource(demo) } : {}),
    ...(late ? { fallback: late.handle } : { staticDir: join(PACKAGE_DIR, 'dist') }),
  });
  if (late) late.set((await attachDevPage(server.server)).middlewares);
  console.log(`Media editor (experimental) at ${server.url}`);
  console.log(`Film file: ${store.path}`);
  console.log(
    choice.mode === 'api'
      ? `Prompt box: on, ${runner?.label ?? ''} through ANTHROPIC_API_KEY.`
      : choice.mode === 'cli'
        ? 'Prompt box: on, through your Claude Code sign-in (`claude` on PATH, no API key).'
        : `Prompt box: off. ${choice.help ?? ''}`,
  );
  if (shouldOpen(process.env, Boolean(process.stdout.isTTY))) openBrowser(server.url);
}

main().catch((err) => {
  console.error(err instanceof NoFilmFileError ? err.message : err);
  process.exit(1);
});
