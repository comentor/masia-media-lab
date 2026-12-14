/**
 * `pnpm dev` (Vite middleware, hot reload) and `pnpm start` (the built page).
 * Loads editor/.env when it exists, opens the working film, starts the server on the loopback interface with the Keys panel and
 * opens the page. The server asks who answers the prompt box for the Anthropic key in use (the environment's, else the one saved
 * in the Keys panel), at start and whenever the panel changes it. A saved key is handed to the API client in this process: it is
 * never put into the environment, so the `claude` process of the cli mode does not get it either.
 */
import Anthropic from '@anthropic-ai/sdk';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { KEY_NAMES, KeyError, keysFile, shortPath } from '@masia-media-lab/keys';
import { DEMO_PROMPTS, NoFilmFileError, PACKAGE_DIR, demoSource, demoSpec, isDemoWorkingCopy, openStore, resolveDemo, resolveSpecPath } from './config';
import { attachDevPage, lateMiddleware } from './dev';
import { resolveFootage } from './footage-source';
import { ClaudeSession, cliRunner } from './llm/claude-cli';
import { DEFAULT_MODEL } from './llm/loop';
import { selectMode, type ModeChoice } from './llm/modes';
import { apiRunner, type PromptRunner } from './llm/runner';
import { openBrowser, shouldOpen } from './open-browser';
import { registerSceneEngines } from './engines';
import { registerFlightWorlds } from './flight';
import { createEditorServer, type PickedRunner } from './server';
import { REGISTRY } from '@masia-media-lab/studio-tools';

async function main(): Promise<void> {
  registerSceneEngines();
  registerFlightWorlds();
  const envFile = join(PACKAGE_DIR, '.env');
  if (existsSync(envFile)) {
    // still read, for the setups that keep a key there; but a file inside the project is one copy, a slip or a backup away from git
    const inFile = KEY_NAMES.filter((n) => Boolean(parseEnv(readFileSync(envFile, 'utf8'))[n]));
    if (inFile.length > 0) console.warn(`editor/.env sets ${inFile.join(', ')}: it is read, but a key is safer saved under ⋯ → Keys on the page (kept outside the project) or set in your shell.`);
    process.loadEnvFile(envFile);
  }
  // refuses an MML_KEYS_FILE that is not absolute or is inside the project, before anything starts
  const keys = { file: keysFile(process.env), env: process.env };

  const dev = process.argv.includes('--dev');
  const args = process.argv.slice(2);
  const demo = resolveDemo(args, process.env);
  // the published cut's timings dress the demo's own copy only; a film file the person chose is opened as it is, or refused
  const ours = isDemoWorkingCopy(args, process.env);
  const footage = ours ? await resolveFootage(demo, process.env, { cacheDir: join(PACKAGE_DIR, '.work', 'footage'), log: console.log }) : null;
  const store = await openStore(resolveSpecPath(args, process.env), demo, footage, { seed: ours });

  const model = process.env['MML_EDITOR_MODEL'];
  /** The Claude Code session, made once: a key that comes and goes does not cost it its conversation. */
  let cli: PromptRunner | undefined;
  let first: { choice: ModeChoice; label?: string } | undefined;
  const pickRunner = (key: string | null): PickedRunner => {
    const choice = selectMode({ ...process.env, ANTHROPIC_API_KEY: key ?? undefined });
    let runner: PromptRunner | null = null;
    if (choice.mode === 'api' && key) {
      runner = apiRunner({ client: new Anthropic({ apiKey: key }), model: model ?? DEFAULT_MODEL, registry: REGISTRY, store });
    } else if (choice.mode === 'cli' && choice.bin) {
      cli ??= cliRunner(
        new ClaudeSession({
          bin: choice.bin,
          mcp: { command: process.execPath, args: [join(PACKAGE_DIR, 'bin', 'mcp.mjs'), '--spec', store.path, '--demo', demo] },
          workDir: join(PACKAGE_DIR, '.work', 'claude-cli'),
          model,
        }),
      );
      runner = cli;
    }
    first ??= { choice, ...(runner ? { label: runner.label } : {}) };
    return { runner, ...(choice.help ? { offHelp: choice.help } : {}) };
  };

  const explicitPort = process.env['PORT'] !== undefined;
  const port = Number(process.env['PORT'] ?? 4310);
  // the dev page is handed in once the server listens: Vite's hot-reload socket goes on that server, on whatever port was free
  const late = dev ? lateMiddleware() : null;
  const server = await createEditorServer({
    store,
    agent: null,
    keys,
    pickRunner,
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
  const choice = first?.choice;
  const fromEnv = Boolean(process.env['ANTHROPIC_API_KEY']?.trim());
  console.log(
    choice?.mode === 'api'
      ? `Prompt box: on, ${first?.label ?? ''} through the Anthropic key ${fromEnv ? 'in ANTHROPIC_API_KEY' : 'saved in Keys'}.`
      : choice?.mode === 'cli'
        ? 'Prompt box: on, through your Claude Code sign-in (`claude` on PATH, no API key).'
        : `Prompt box: off. ${choice?.help ?? ''}`,
  );
  console.log(`Keys: ⋯ → Keys on the page; saved keys are kept in ${shortPath(keys.file)} (an environment variable wins).`);
  if (shouldOpen(process.env, Boolean(process.stdout.isTTY))) openBrowser(server.url);
}

main().catch((err) => {
  console.error(err instanceof NoFilmFileError || err instanceof KeyError ? err.message : err);
  process.exit(1);
});
