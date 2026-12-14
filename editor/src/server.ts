/**
 * The page's backend: a tiny local HTTP server on node:http, no framework.
 *
 *   GET  /api/events   server-sent events: the spec on every change, the change log, the prompt box's run steps, and
 *                      `file-error` (the parse error, then null again) while the film file cannot be read: the page goes on
 *                      showing the last good film
 *   GET  /api/state    the same as one JSON snapshot (first paint, tests)
 *   POST /api/tool     one studio tool call from the page (a drag, an inspector field, a viewer's "save to scene"); same
 *                      tools, same log
 *   POST /api/prompt   start a prompt-box run: an LLM tool-use loop over the same tools
 *   POST /api/stop     stop the run in flight
 *   POST /api/reset    put the demo film back, empty the change log, start the prompt box's conversation over (only when the
 *                      editor runs on its own demo film: on anyone's film file it answers 409 and touches nothing)
 *   GET  /api/keys     the Keys panel: every provider, whether its key is set (from the environment, from the keys file, or not),
 *                      the last four characters of the one in use, and where the keys file is. A key is never sent back whole
 *   POST /api/keys     save a provider's key `{ env, value }` to the keys file (outside the project, readable by the user alone; the keys package)
 *   POST /api/keys/delete  delete a saved key `{ env }`; the file goes with its last key
 *
 * The file is the only state: an MCP client editing it from another process shows up on the page because this server
 * watches the file, not because it was told. It binds to the loopback interface and refuses foreign Host/Origin headers,
 * since it writes files and spends API credits; the keys endpoints also refuse a fetch the browser marks as from another site.
 * A saved Anthropic key reaches the prompt box's runner in this process (`pickRunner`), never an environment, a log or a page.
 */
import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, relative, sep } from 'node:path';
import { KeyError, deleteKey, readKeys, resolveKey, saveKey, shortPath, statusOf } from '@masia-media-lab/keys';
import type { AgentClient, RunEvent } from './llm/loop';
import { OFF_HELP } from './llm/modes';
import { apiRunner, type PromptRunner } from './llm/runner';
import { PANEL_FRAME, declaredBlenderRenderer, planBlenderFrame, type BlenderFrameRenderer } from './blender-frame';
import { LAYER_VIEWERS_PATH, REPO, VIEWERS_PATH, blenderScenes, serveLayerViewer, serveViewer, viewersByGenerator, worldExplorers } from './viewers';
import { LAB_ASSETS_PATH, labAssets } from './lab-assets';
import { escapesOrIsPrivate, isLocalHost, isPrivatePath, pipeFile } from '@masia-media-lab/player/node';
import { GENERATORS, engineIds, engineParamsJsonSchema, type FilmSpec, type ParamValue } from '@masia-media-lab/spec';
import { REGISTRY, callTool, registerSceneRenderer, type FilmStore, type LogEntry, type Registry, type SceneRenderer } from '@masia-media-lab/studio-tools';
import { exportSceneRenderer, type RenderProgress } from './render';

export interface AgentConfig {
  client: AgentClient;
  model: string;
}

/** Who answers the prompt box, as {@link EditorServerOptions.pickRunner} decides it. */
export interface PickedRunner {
  runner: PromptRunner | null;
  /** What the box says when `runner` is null (default: {@link OFF_HELP}). */
  offHelp?: string;
}

/** The variable the prompt box's API key is kept under. */
const ANTHROPIC = 'ANTHROPIC_API_KEY';

export interface EditorServerOptions {
  store: FilmStore;
  registry?: Registry;
  /** The API loop's client and model; with `runner` unset, null means the prompt box is off. */
  agent: AgentConfig | null;
  /** Who answers the prompt box when it is not the API loop (Claude Code over MCP). Wins over `agent`. */
  runner?: PromptRunner | null;
  /** What the box says when it is off (default: {@link OFF_HELP}). */
  offHelp?: string;
  /** Prompts to offer as one-click chips on the first screen, written for the film being served. */
  suggestions?: readonly string[];
  /** Built page to serve (production). */
  staticDir?: string;
  /** Dev middleware (Vite) that gets every request this server does not answer itself. */
  fallback?: (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
  port?: number;
  /** How many ports to try, counting from `port`, when one is taken or refused with EACCES, as a Windows port in an excluded range is (default 1: that is an error). */
  portTries?: number;
  /** Where the server says what it noticed (default: standard error): a film file that cannot be read. */
  log?: (line: string) => void;
  /**
   * The film the demo reset puts back. Give it only when the film file is the editor's own demo working copy: without it
   * there is no reset, the page is told so and `POST /api/reset` answers 409. A film file someone else made is never replaced.
   */
  reseed?: () => Promise<FilmSpec>;
  /**
   * The film the draft was opened from: resetting an engine param in the inspector puts back the value it has there (the demo's
   * own example file, not its working copy). Default: the film file as it is when the server starts.
   */
  base?: FilmSpec;
  /**
   * The keys file and the environment the Keys panel reads (the keys package: the environment wins over the file). With it the page
   * gets `GET /api/keys`, `POST /api/keys` and `POST /api/keys/delete`; without it they answer 404 and the page offers no Keys panel.
   */
  keys?: { file: string; env: Readonly<Record<string, string | undefined>> };
  /**
   * Who answers the prompt box for the Anthropic key in use (null: there is none): asked at start, and again whenever the Keys panel
   * changes that key, so a saved key turns the box on without a restart. Wins over `runner` and `agent`. Used with `keys`.
   */
  pickRunner?: (anthropicKey: string | null) => PickedRunner | Promise<PickedRunner>;
  /**
   * Who renders a scene for `studio_scene_render`. Default: the film export in a child process, its frame counts sent to the
   * pages as `render` events. null: this server registers none (the tool is refused unless the process registered one itself).
   */
  sceneRenderer?: ((onProgress: (p: RenderProgress) => void) => SceneRenderer) | null;
  /** The lab folder whose packages' built viewers `/viewers/` serves (default: this lab); a test points it at a folder of its own. */
  viewersRepo?: string;
  /**
   * Who renders one Blender frame for the Blender panel (`POST /api/blender/frame`). Default: the package that declares the
   * layer's Blender scene (its `frame` module). null: none (the panel says so). A test hands in a fake.
   */
  blenderRenderer?: BlenderFrameRenderer | null;
  /** The asset cache `/lab-assets/` serves from and fetches into (default: the lab's); a test points it at a folder of its own. */
  assetsCacheDir?: string;
  /** Who downloads an asset missing from the cache (default: fetch); a test hands in its own. */
  assetsFetch?: typeof fetch;
}

/** The engine params of every layer that has any, per scene and layer: what the page resets a param to. */
export function filmParamsOf(spec: FilmSpec | null): Record<string, Record<string, Record<string, ParamValue>>> {
  const out: Record<string, Record<string, Record<string, ParamValue>>> = {};
  for (const scene of spec?.scenes ?? []) {
    for (const layer of scene.layers) {
      if (layer.kind !== 'procedural' || !layer.params || Object.keys(layer.params).length === 0) continue;
      (out[scene.id] ??= {})[layer.id] = { ...layer.params };
    }
  }
  return out;
}

export interface EditorServer {
  url: string;
  port: number;
  server: Server;
  close(): Promise<void>;
}

const LOG_TAIL = 300;
const BODY_LIMIT = 256 * 1024;
/**
 * How long a film file that cannot be read is given to turn readable before the pages are told it is broken. The store already
 * looks again for a quarter of a second; a writer that truncates the file and then writes it (an editor saving by hand) can take
 * longer than that on a busy machine, and a page must not flash an error for a save that is about to finish.
 */
const FILE_ERROR_GRACE_MS = 300;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

/** An `Origin` header from this machine's page. `null` (a sandboxed frame, a file page) or anything unparsable is foreign. */
function isLocalOrigin(origin: string): boolean {
  try {
    return isLocalHost(new URL(origin).host);
  } catch {
    return false;
  }
}

/** A request the client got wrong: answered with its own status and message instead of a 500. */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const NO_RESET_HELP = 'This is your own film file, so the editor does not reset it. Reset only works on the demo film: start the editor without --spec or MML_FILM_SPEC.';

export async function createEditorServer(opts: EditorServerOptions): Promise<EditorServer> {
  const { store, agent } = opts;
  const registry = opts.registry ?? REGISTRY;
  let runner: PromptRunner | null = opts.runner !== undefined ? opts.runner : agent ? apiRunner({ client: agent.client, model: agent.model, registry, store }) : null;
  let offHelp = opts.offHelp ?? OFF_HELP;
  const clients = new Set<ServerResponse>();
  /** What every connected page has been sent last: a page that connects now starts from this, in the same tick it is subscribed. */
  let lastSpec: FilmSpec | undefined;
  let lastLog: LogEntry[] = [];
  let lastSpecJson = '';
  let lastLogJson = '';
  let running: { runId: string; abort: AbortController } | null = null;
  /** Why the film file cannot be read right now, null while it can. The pages keep the last good film and are told this as well. */
  let fileError: string | null = null;
  const log = opts.log ?? ((line: string): void => console.error(line));

  // ── keys: the prompt box follows the Anthropic key in use ───────────────────────────────────────────────────────────
  /** The Anthropic key the runner was picked for, held in this process only. */
  let pickedFor: string | null = null;
  /** The Anthropic key in use now: the environment's, else the saved one. A keys file that cannot be read is said once and passed over. */
  const anthropicKey = async (): Promise<string | null> => {
    if (!opts.keys) return null;
    try {
      return (await resolveKey(ANTHROPIC, opts.keys.env, opts.keys.file))?.value ?? null;
    } catch (err) {
      if (!(err instanceof KeyError)) throw err;
      log(`Keys: ${err.message}`);
      return opts.keys.env[ANTHROPIC]?.trim() || null;
    }
  };
  async function pickRunner(key: string | null): Promise<void> {
    if (!opts.pickRunner) return;
    const next = await opts.pickRunner(key);
    const old = runner;
    runner = next.runner;
    offHelp = next.offHelp ?? OFF_HELP;
    pickedFor = key;
    if (old && old !== runner) await old.close?.().catch(() => undefined);
  }
  if (opts.pickRunner) await pickRunner(await anthropicKey());

  const send = (res: ServerResponse, event: string, data: unknown): void => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const broadcast = (event: string, data: unknown): void => {
    for (const res of clients) send(res, event, data);
  };
  // a single-scene render's frame counts go to every page as `render` events (the inspector's "Render scene" shows them)
  const makeRenderer = opts.sceneRenderer === undefined ? (onProgress: (p: RenderProgress) => void) => exportSceneRenderer({ onProgress }) : opts.sceneRenderer;
  const unregisterRenderer = makeRenderer ? registerSceneRenderer(makeRenderer((p) => broadcast('render', p))) : null;

  // read once: the edits made after the server starts move the draft, never the film a reset puts back
  const filmParams = filmParamsOf(opts.base ?? (await store.read().then((d) => d.spec, () => null)));

  const hello = (): Record<string, unknown> => ({
    file: store.label,
    llm: runner
      ? { configured: true, mode: runner.mode, label: runner.label }
      : { configured: false, mode: 'off', label: 'off', help: offHelp },
    suggestions: opts.suggestions ?? [],
    /** Whether the page may offer "reset demo": only on the demo film (see {@link EditorServerOptions.reseed}). */
    canReset: opts.reseed !== undefined,
    tools: registry.tools.map((t) => ({ name: t.name, description: t.description, write: t.write })),
    running: running !== null,
    /** Every generator id, and the params schema (JSON Schema) of each that has one: what the inspector draws a field for. Read in this process, the one that runs the tools. */
    generators: [...GENERATORS],
    engines: Object.fromEntries(engineIds().map((id) => [id, engineParamsJsonSchema(id)])),
    /** The engine params of the film the draft was opened from (see {@link EditorServerOptions.base}). */
    filmParams,
    /** The engine packages' own viewers, by generator id (each package declares its own in its package.json): the one this server builds and serves, and the published copy. */
    viewers: viewersByGenerator(opts.viewersRepo),
    /** The Blender scenes a package renders (declared the same way): a layer whose viewer is one gets the Blender panel. */
    blenderScenes: Object.keys(blenderScenes(opts.viewersRepo)),
    /** The pages that fly a Blender scene's world at full scale, by scene (a viewer's `explores`): the layer's "Explore the world". */
    explorers: worldExplorers(opts.viewersRepo),
    /** Whether the page may offer the Keys panel (see {@link EditorServerOptions.keys}). */
    keysPanel: opts.keys !== undefined,
  });

  async function snapshot(): Promise<{ spec: FilmSpec; log: LogEntry[] } & Record<string, unknown>> {
    return { ...hello(), spec: (await store.read()).spec, log: await store.readLog(LOG_TAIL) };
  }

  // ── file watching: the file is the source of truth, whoever wrote it ───────────────────────────────────────────
  let timer: NodeJS.Timeout | undefined;
  const tryRead = async (): Promise<{ spec: FilmSpec } | { problem: string }> => {
    try {
      return { spec: (await store.read()).spec };
    } catch (e) {
      return { problem: e instanceof Error ? e.message : String(e) };
    }
  };
  /** Say, once per change, whether the film file can be read: a server log line and an event to every page. */
  const setFileError = (problem: string | null): void => {
    if (problem === fileError) return;
    fileError = problem;
    if (problem !== null) log(`The film file ${store.label} cannot be read, the page keeps the last good film: ${problem}`);
    else log(`The film file ${store.label} can be read again.`);
    broadcast('file-error', { message: problem });
  };
  async function publishOnce(): Promise<void> {
    let read = await tryRead();
    // A save that is still under way is not a broken file: look once more before saying so.
    if ('problem' in read) {
      await sleep(FILE_ERROR_GRACE_MS);
      read = await tryRead();
    }
    if ('spec' in read) {
      setFileError(null);
      const specJson = JSON.stringify(read.spec);
      if (specJson !== lastSpecJson) {
        lastSpecJson = specJson;
        lastSpec = read.spec;
        broadcast('spec', read.spec);
      }
    } else {
      // a bad edit by hand: keep showing the last good spec, and say what is wrong with the file
      setFileError(read.problem);
    }
    const log = await store.readLog(LOG_TAIL);
    const logJson = JSON.stringify(log.map((e) => e.id));
    if (logJson !== lastLogJson) {
      lastLogJson = logJson;
      lastLog = log;
      broadcast('log', log);
    }
  }
  /**
   * Read the file and tell the pages what changed, one read at a time. Two reads running side by side can finish in the other
   * order, and the one that read the older film would then be sent after the newer one; a change that arrives while a read is
   * under way is picked up by one more read once it is done, and every caller waits for that one too.
   */
  let publishing: Promise<void> | undefined;
  let publishAgain = false;
  function publishChanges(): Promise<void> {
    if (publishing) {
      publishAgain = true;
      return publishing;
    }
    publishing = (async () => {
      try {
        do {
          publishAgain = false;
          await publishOnce();
        } while (publishAgain);
      } finally {
        publishing = undefined;
      }
    })();
    return publishing;
  }
  const publishQuietly = (): void => void publishChanges().catch(() => undefined);
  const stopWatching = store.watch(() => {
    clearTimeout(timer);
    timer = setTimeout(publishQuietly, 40);
  });
  await publishChanges();

  // ── requests ───────────────────────────────────────────────────────────────────────────────────────────────────
  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      // Past the limit nothing more is kept, but the upload is still read to its end: a connection cut while the client is
      // writing shows the client a reset instead of the 413 (the request stream destroys its socket when the loop is left).
      if (size <= BODY_LIMIT) chunks.push(chunk as Buffer);
    }
    if (size > BODY_LIMIT) throw new HttpError(413, 'Request body too large.');
    const text = Buffer.concat(chunks).toString('utf8');
    if (text === '') return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new HttpError(400, 'The request body is not valid JSON.');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'The request body must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  }

  async function startRun(prompt: string): Promise<Record<string, unknown>> {
    if (!runner) return { ok: false, configured: false, help: offHelp };
    if (running) return { ok: false, busy: true, help: 'A run is already in progress. Stop it or wait for it to finish.' };
    const runId = `run-${randomBytes(3).toString('hex')}`;
    const abort = new AbortController();
    running = { runId, abort };
    const now = (): string => new Date().toISOString();
    // If the prompt cannot even be logged (the file is locked by another writer, say), nothing runs and the box stays free.
    try {
      await store.appendLog({
        id: `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
        at: now(),
        actor: 'llm',
        runId,
        tool: '(prompt)',
        args: { prompt },
        mode: 'read',
        message: prompt,
        version: { from: -1, to: -1 },
        changes: [],
        truncated: 0,
      });
    } catch (e) {
      running = null;
      throw e;
    }
    let answer = '';
    const onEvent = (event: RunEvent): void => {
      if (event.type === 'text') answer += event.delta;
      broadcast('run', event);
    };
    const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));
    let ended = false;
    const track = (event: RunEvent): void => {
      if (event.type === 'done') ended = true;
      onEvent(event);
    };
    void runner
      .run({ prompt, runId, onEvent: track, signal: abort.signal })
      .then(
        async () => {
          if (answer.trim() === '') return;
          try {
            await store.appendLog({
              id: `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
              at: now(),
              actor: 'llm',
              runId,
              tool: '(answer)',
              args: {},
              mode: 'read',
              message: answer.trim(),
              version: { from: -1, to: -1 },
              changes: [],
              truncated: 0,
            });
          } catch (e) {
            // the run is over and its answer is on the page; only the change log lacks it, and the page is told so
            broadcast('run', { type: 'error', runId, message: `The answer could not be saved to the change log: ${why(e)}` });
          }
        },
        // A runner is meant to report a failure as an event and not throw; one that throws anyway is a failed run, not a log problem,
        // and the prompt box is let go of (a run that never says "done" would leave it busy on the page).
        (e: unknown) => {
          broadcast('run', { type: 'error', runId, message: `The run failed: ${why(e)}` });
          if (!ended) broadcast('run', { type: 'done', runId, stopReason: 'error', turns: 0, usage: { input: 0, output: 0 } });
        },
      )
      .finally(() => {
        running = null;
        publishQuietly();
      });
    return { ok: true, runId };
  }

  /** What the Keys panel shows: never a key, only the last four characters of the one in use. */
  async function keysView(): Promise<Record<string, unknown>> {
    const { file, env } = opts.keys!;
    try {
      return { file: shortPath(file), providers: statusOf(await readKeys(file), env) };
    } catch (err) {
      if (!(err instanceof KeyError)) throw err;
      return { file: shortPath(file), providers: statusOf({}, env), problem: err.message };
    }
  }

  /** `GET /api/keys`, `POST /api/keys`, `POST /api/keys/delete`. A key that cannot be saved is a 400 that names the variable, not the value. */
  async function handleKeys(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    // a page of another site, even one on this machine, is not let near the keys (browsers mark their fetches with this header)
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') throw new HttpError(403, "The keys answer this machine's editor page only.");
    if (req.method === 'GET' && path === '/api/keys') {
      json(res, 200, await keysView());
      return;
    }
    if (req.method !== 'POST') throw new HttpError(405, 'Use GET /api/keys, or POST to save or delete.');
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Send application/json.');
    const body = await readBody(req);
    const name = typeof body['env'] === 'string' ? body['env'] : '';
    // the run in flight keeps the key it started with; a new one is taken once it is over
    if (name === ANTHROPIC && running) {
      json(res, 409, { ok: false, help: 'Stop the running prompt first, then change the Anthropic key.' });
      return;
    }
    const { file } = opts.keys!;
    let deleted: boolean | undefined;
    try {
      if (path === '/api/keys') await saveKey(file, name, typeof body['value'] === 'string' ? body['value'] : '');
      else deleted = await deleteKey(file, name);
    } catch (err) {
      if (!(err instanceof KeyError)) throw err;
      json(res, 400, { ok: false, help: err.message });
      return;
    }
    log(deleted === undefined ? `Keys: ${name} saved in ${shortPath(file)}.` : deleted ? `Keys: ${name} deleted from ${shortPath(file)}.` : `Keys: no ${name} was saved.`);
    if (name === ANTHROPIC && opts.pickRunner) {
      const key = await anthropicKey();
      if (key !== pickedFor) {
        await pickRunner(key);
        broadcast('hello', hello());
      }
    }
    json(res, 200, { ok: true, ...(deleted === undefined ? {} : { deleted }), ...(await keysView()) });
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
    if (path === '/api/keys' || path === '/api/keys/delete') {
      if (!opts.keys) return false;
      await handleKeys(req, res, path);
      return true;
    }
    if (req.method === 'GET' && path === '/api/events') {
      // Bring the pages that are connected up to the file, then give this one that same state and subscribe it without a pause in
      // between (no await): a change cannot be published after the state was taken and before the page listens, and the state it
      // starts from is never older than one it is sent afterwards.
      let gone = false;
      res.on('close', () => {
        gone = true;
        clients.delete(res);
      });
      await publishChanges();
      if (gone) return true;
      if (!lastSpec) throw new HttpError(503, fileError ? `The film file cannot be read right now: ${fileError}` : 'The film file cannot be read right now.');
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      clients.add(res);
      send(res, 'hello', hello());
      send(res, 'spec', lastSpec);
      send(res, 'log', lastLog);
      if (fileError !== null) send(res, 'file-error', { message: fileError });
      return true;
    }
    if (req.method === 'GET' && path === '/api/state') {
      json(res, 200, await snapshot());
      return true;
    }
    if (req.method !== 'POST' || !path.startsWith('/api/')) return false;
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
      json(res, 415, { error: 'Send application/json.' });
      return true;
    }
    const body = await readBody(req);
    switch (path) {
      case '/api/tool': {
        const name = typeof body['name'] === 'string' ? body['name'] : '';
        const { result, entry } = await callTool(registry, name, body['args'], { store, actor: 'ui' });
        json(res, 200, { result, entryId: entry.id });
        return true;
      }
      case '/api/prompt': {
        const prompt = typeof body['prompt'] === 'string' ? body['prompt'].trim() : '';
        if (prompt === '') json(res, 400, { ok: false, help: 'Write what you want changed.' });
        else json(res, 200, await startRun(prompt));
        return true;
      }
      case '/api/blender/frame': {
        json(res, 200, await blenderFrame(body));
        return true;
      }
      case '/api/stop':
        running?.abort.abort();
        json(res, 200, { ok: true });
        return true;
      case '/api/reset': {
        if (!opts.reseed) {
          json(res, 409, { ok: false, help: NO_RESET_HELP });
          return true;
        }
        if (running) {
          json(res, 409, { ok: false, help: 'Stop the running prompt first.' });
          return true;
        }
        await store.reset(await opts.reseed());
        // A conversation about the old film answers from memory ("that split is already done"), so it starts over.
        await runner?.forget?.().catch(() => undefined);
        await publishChanges();
        json(res, 200, { ok: true });
        return true;
      }
      default:
        return false;
    }
  }

  // ── the Blender panel: one frame of a layer's Blender viewer at the playhead, one render at a time ──────────────────
  const blender = opts.blenderRenderer === undefined ? declaredBlenderRenderer(opts.viewersRepo) : opts.blenderRenderer;
  let blenderBusy = false;
  async function blenderFrame(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sceneId = typeof body['scene'] === 'string' ? body['scene'] : '';
    const layerId = typeof body['layer'] === 'string' ? body['layer'] : '';
    const atMs = typeof body['atMs'] === 'number' ? body['atMs'] : Number.NaN;
    const plan = planBlenderFrame((await store.read()).spec, sceneId, layerId, atMs, Object.keys(blenderScenes(opts.viewersRepo)));
    if (!plan.ok) throw new HttpError(plan.status, plan.error);
    if (!blender) return { ok: false, reason: 'This editor was started without a Blender renderer.', run: 'corepack pnpm dev' };
    const ready = await blender.readiness(plan.scene);
    if (!ready.ok) return { ok: false, reason: ready.reason, run: ready.run };
    if (blenderBusy) return { ok: false, reason: 'A Blender frame is rendering already; wait for it.' };
    blenderBusy = true;
    try {
      const r = await blender.render({ scene: plan.scene, path: plan.path, atS: plan.atS, ...PANEL_FRAME });
      return { ok: true, image: `data:image/png;base64,${Buffer.from(r.png).toString('base64')}`, seconds: r.seconds, frame: r.frame, atS: plan.atS, path: plan.pathName, size: `${PANEL_FRAME.width}x${PANEL_FRAME.height}`, samples: PANEL_FRAME.samples };
    } catch (err) {
      return { ok: false, reason: `Blender did not render the frame: ${err instanceof Error ? err.message : String(err)}` };
    } finally {
      blenderBusy = false;
    }
  }

  async function serveStatic(res: ServerResponse, path: string): Promise<void> {
    const root = opts.staticDir as string;
    const wanted = normalize(join(root, path === '/' ? 'index.html' : path));
    const inside = wanted === root || wanted.startsWith(root + sep);
    let file = inside ? wanted : join(root, 'index.html');
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) file = join(root, 'index.html');
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(await readFile(file));
  }

  /** The film's media: files next to the spec file, read-only, with byte ranges so a clip can be seeked. */
  async function serveMedia(req: IncomingMessage, res: ServerResponse, rel: string): Promise<void> {
    const root = store.mediaDir;
    if (root === null) {
      res.writeHead(404).end('Not found');
      return;
    }
    let name: string;
    try {
      name = decodeURIComponent(rel);
    } catch {
      throw new HttpError(400, 'Bad media path.');
    }
    const file = normalize(join(root, name));
    if (file.startsWith(root + sep) && isPrivatePath(relative(root, file))) {
      res.writeHead(403).end('Not served');
      return;
    }
    const info = file.startsWith(root + sep) ? await stat(file).catch(() => null) : null;
    if (!info?.isFile()) {
      res.writeHead(404).end('Not found');
      return;
    }
    // an 8.3 short name or a link can lead into .git or out of the folder under a name the check above cannot read
    if (escapesOrIsPrivate(root, file)) {
      res.writeHead(403).end('Not served');
      return;
    }
    const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && (range[1] !== '' || range[2] !== '')) {
      const start = range[1] === '' ? Math.max(0, info.size - Number(range[2])) : Number(range[1]);
      const end = range[1] === '' || range[2] === '' ? info.size - 1 : Math.min(Number(range[2]), info.size - 1);
      if (start > end || start >= info.size) {
        res.writeHead(416, { 'content-range': `bytes */${info.size}` }).end();
        return;
      }
      res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${info.size}`, 'content-length': end - start + 1 });
      pipeFile(file, res, { start, end });
      return;
    }
    res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': info.size });
    pipeFile(file, res);
  }

  const serveAsset = labAssets({ repo: opts.viewersRepo ?? REPO, log, ...(opts.assetsCacheDir ? { cacheDir: opts.assetsCacheDir } : {}), ...(opts.assetsFetch ? { fetchImpl: opts.assetsFetch } : {}) });

  const server = createServer((req, res) => {
    void (async () => {
      try {
        if (!isLocalHost(req.headers.host)) {
          res.writeHead(403).end('Forbidden');
          return;
        }
        const origin = req.headers.origin;
        const path = new URL(req.url ?? '/', 'http://localhost').pathname;
        // a layer's own viewer page runs sandboxed (an opaque origin, "null"): it may read its own folder, nothing else
        const sandboxedRead = origin === 'null' && req.method === 'GET' && path.startsWith(LAYER_VIEWERS_PATH);
        if (origin !== undefined && !isLocalOrigin(origin) && !sandboxedRead) {
          res.writeHead(403).end('Forbidden');
          return;
        }
        if (req.method === 'GET' && path.startsWith('/media/')) {
          await serveMedia(req, res, path.slice('/media/'.length));
          return;
        }
        if (req.method === 'GET' && path.startsWith(LAB_ASSETS_PATH)) {
          await serveAsset(res, path.slice(LAB_ASSETS_PATH.length));
          return;
        }
        if (req.method === 'GET' && path.startsWith(VIEWERS_PATH)) {
          await serveViewer(res, path.slice(VIEWERS_PATH.length), opts.viewersRepo);
          return;
        }
        if (req.method === 'GET' && path.startsWith(LAYER_VIEWERS_PATH)) {
          if (store.mediaDir === null) res.writeHead(404).end('This film has no folder');
          else await serveLayerViewer(res, path.slice(LAYER_VIEWERS_PATH.length), (await store.read()).spec, store.mediaDir);
          return;
        }
        if (path.startsWith('/api/')) {
          if (await handleApi(req, res, path)) return;
          json(res, 404, { error: 'No such endpoint.' });
          return;
        }
        if (opts.fallback) opts.fallback(req, res, () => res.writeHead(404).end('Not found'));
        else if (opts.staticDir) await serveStatic(res, path);
        else res.writeHead(404).end('Not found');
      } catch (err) {
        if (!res.headersSent) json(res, err instanceof HttpError ? err.status : 500, { error: err instanceof Error ? err.message : 'Failed.' });
        else res.end();
      }
    })();
  });

  const keepAlive = setInterval(() => {
    for (const res of clients) res.write(': keep-alive\n\n');
  }, 20_000);
  keepAlive.unref();

  const first = opts.port ?? 0;
  const tries = first === 0 ? 1 : (opts.portTries ?? 1);
  for (let attempt = 0; ; attempt++) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(first + attempt, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
      break;
    } catch (err) {
      // Windows keeps excluded port ranges (Hyper-V, WinNAT) and answers EACCES, not EADDRINUSE, for a port inside one: also a port to skip
      const code = (err as NodeJS.ErrnoException).code;
      if ((code !== 'EADDRINUSE' && code !== 'EACCES') || attempt + 1 >= tries) {
        clearInterval(keepAlive);
        clearTimeout(timer);
        stopWatching();
        unregisterRenderer?.();
        throw err;
      }
    }
  }
  const port = (server.address() as AddressInfo).port;

  return {
    url: `http://localhost:${port}`,
    port,
    server,
    async close() {
      clearInterval(keepAlive);
      clearTimeout(timer);
      stopWatching();
      unregisterRenderer?.();
      running?.abort.abort();
      await runner?.close?.().catch(() => undefined);
      for (const res of clients) res.end();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
