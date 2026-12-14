/**
 * The Keys panel's endpoints: a key is saved to the keys file outside the project (readable by the user alone) and never comes back to a page, only its last
 * four characters; the endpoints answer this machine's page only; the prompt box picks up a saved Anthropic key without a restart; and
 * after save and delete the key is in no answer, no event, no server log line, no film file and no change log.
 */
import { randomInt } from 'node:crypto';
import { request } from 'node:http';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_ROOT } from '@masia-media-lab/keys';
import type { PromptRunner } from '../src/llm/runner';
import { createEditorServer, type EditorServer } from '../src/server';
import { bench, type Bench } from './helpers';
import { keysTestRoot } from '../../keys/test/where.ts';

// made up at each run (the gitleaks allowlist's shape): the only copies are the ones this test makes, or a leak
const KEY = `recorded-anthropic-key-${randomInt(1000, 10000)}`;
const RUNWAY = `recorded-runway-key-${randomInt(1000, 10000)}`;

let b: Bench;
let dir: string;
let file: string;
let srv: EditorServer | undefined;
let logged: string[];
let picked: Array<string | null>;
beforeEach(async () => {
  b = await bench();
  dir = await mkdtemp(join(keysTestRoot(), 'mml-editor-keys-'));
  file = join(dir, 'masia-media-lab', 'keys.json');
  logged = [];
  picked = [];
});
afterEach(async () => {
  await srv?.close();
  srv = undefined;
  await b.cleanup();
  await rm(dir, { recursive: true, force: true });
});

const fakeRunner = (mode: 'api' | 'cli', label: string): PromptRunner => ({ mode, label, run: async () => undefined });

async function start(env: Record<string, string | undefined> = {}): Promise<void> {
  srv = await createEditorServer({
    store: b.store,
    agent: null,
    runner: null,
    keys: { file, env },
    pickRunner: (key) => {
      picked.push(key === null ? null : `••••${key.slice(-4)}`);
      return key ? { runner: fakeRunner('api', 'model-x') } : { runner: null, offHelp: 'off: no key' };
    },
    log: (line) => logged.push(line),
  });
}

const url = (path: string): string => `http://127.0.0.1:${srv!.port}${path}`;
const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(url(path), { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: res.status, text: await res.text() };
};
const get = async (path: string, headers: Record<string, string> = {}) => {
  const res = await fetch(url(path), { headers });
  return { status: res.status, text: await res.text() };
};
/** The first `hello` the event stream sends. */
async function hello(): Promise<Record<string, any>> {
  const res = await fetch(url('/api/events'));
  const reader = res.body!.getReader();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
    const m = /event: hello\ndata: (.*)\n\n/.exec(text);
    if (m) {
      await reader.cancel();
      return JSON.parse(m[1]!) as Record<string, any>;
    }
  }
  throw new Error('no hello');
}

describe('the Keys endpoints', () => {
  it('lists every provider with its status, and saves a key that only comes back as its last four characters', async () => {
    await start();
    const before = JSON.parse((await get('/api/keys')).text) as { file: string; providers: Array<Record<string, unknown>> };
    expect(before.providers.map((p) => [p['id'], p['env'], p['state']])).toEqual([
      ['anthropic', 'ANTHROPIC_API_KEY', 'unset'],
      ['replicate', 'REPLICATE_API_TOKEN', 'unset'],
      ['runway', 'RUNWAY_API_KEY', 'unset'],
      ['topaz', 'TOPAZ_API_KEY', 'unset'],
    ]);
    expect(before.file).toContain('keys.json');

    const saved = await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY });
    expect(saved.status, saved.text).toBe(200);
    expect(saved.text).not.toContain(KEY);
    expect(JSON.parse(saved.text).providers[0]).toMatchObject({ id: 'anthropic', state: 'file', mask: `••••${KEY.slice(-4)}`, saved: true });
    expect(JSON.parse(await readFile(file, 'utf8')).keys).toEqual({ ANTHROPIC_API_KEY: KEY });
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
    const after = await get('/api/keys');
    expect(after.text).not.toContain(KEY);
    expect(after.text).toContain(`••••${KEY.slice(-4)}`);
  });

  it('says a key from the environment is from there and wins over a saved one', async () => {
    await start({ RUNWAY_API_KEY: RUNWAY });
    await post('/api/keys', { env: 'RUNWAY_API_KEY', value: `${RUNWAY}0` });
    const runway = (JSON.parse((await get('/api/keys')).text).providers as Array<Record<string, unknown>>).find((p) => p['id'] === 'runway');
    expect(runway).toMatchObject({ state: 'env', mask: `••••${RUNWAY.slice(-4)}`, saved: true });
  });

  it('refuses what is not a key, and a name that is not a provider, without repeating the value', async () => {
    await start();
    const bad = await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: 'has a space in it, so no' });
    expect(bad.status).toBe(400);
    expect(bad.text).not.toContain('has a space');
    expect((await post('/api/keys', { env: 'PATH', value: KEY })).status).toBe(400);
    expect((await post('/api/keys', { value: KEY })).status).toBe(400);
    await expect(stat(file)).rejects.toThrow();
  });

  it('answers this machine\'s page only: a foreign Host, Origin or a cross-site fetch is refused before anything is read or written', async () => {
    await start();
    const forged = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: srv!.port, path: '/api/keys', headers: { host: 'evil.example' } }, (res) => resolve(res.statusCode ?? 0));
      req.on('error', reject);
      req.end();
    });
    expect(forged).toBe(403);
    expect((await get('/api/keys', { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY }, { origin: 'null' })).status).toBe(403);
    expect((await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post('/api/keys/delete', { env: 'ANTHROPIC_API_KEY' }, { 'sec-fetch-site': 'same-site' })).status).toBe(403);
    // a simple cross-site form post cannot be sent as JSON: it is refused for its type
    expect((await fetch(url('/api/keys'), { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ env: 'ANTHROPIC_API_KEY', value: KEY }) })).status).toBe(415);
    await expect(stat(file)).rejects.toThrow();
    // and the page's own request is let through
    const same = await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY }, { origin: url(''), 'sec-fetch-site': 'same-origin' });
    expect(same.status, same.text).toBe(200);
  });

  it('listens on the loopback interface only', async () => {
    await start();
    expect((srv!.server.address() as { address: string }).address).toBe('127.0.0.1');
  });

  it('keeps no key file inside the project folder', async () => {
    srv = await createEditorServer({ store: b.store, agent: null, keys: { file: join(PROJECT_ROOT, 'editor', '.work', 'keys.json'), env: {} } });
    const res = await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY });
    expect(res.status).toBe(400);
    expect(res.text).toMatch(/inside the project folder/);
    await expect(stat(join(PROJECT_ROOT, 'editor', '.work', 'keys.json'))).rejects.toThrow();
  });

  it('switches the prompt box to a saved Anthropic key and back when it is deleted, without a restart', async () => {
    await start();
    expect((await hello())['llm']).toMatchObject({ configured: false, help: 'off: no key' });
    await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY });
    expect((await hello())['llm']).toMatchObject({ configured: true, mode: 'api', label: 'model-x' });
    expect((await post('/api/keys/delete', { env: 'ANTHROPIC_API_KEY' })).status).toBe(200);
    expect((await hello())['llm']).toMatchObject({ configured: false });
    // the runner is handed the key in this process: the picks are recorded here masked
    expect(picked).toEqual([null, `••••${KEY.slice(-4)}`, null]);
    expect((await hello())['keysPanel']).toBe(true);
  });

  it('keeps the Anthropic key a running prompt started with: a change is refused until the run is over, other keys are not held', async () => {
    let finish!: () => void;
    const over = new Promise<void>((resolve) => (finish = resolve));
    const held: PromptRunner = { mode: 'api', label: 'model-x', run: () => over };
    srv = await createEditorServer({
      store: b.store,
      agent: null,
      runner: null,
      keys: { file, env: {} },
      pickRunner: (key) => (key ? { runner: held } : { runner: null, offHelp: 'off: no key' }),
      log: (line) => logged.push(line),
    });
    const first = await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY });
    expect(first.status, first.text).toBe(200);
    expect(JSON.parse((await post('/api/prompt', { prompt: 'make scene 2 shorter' })).text)).toMatchObject({ ok: true });
    const refused = await post('/api/keys/delete', { env: 'ANTHROPIC_API_KEY' });
    expect(refused.status).toBe(409);
    expect(JSON.parse(refused.text)).toEqual({ ok: false, help: 'Stop the running prompt first, then change the Anthropic key.' });
    const runway = await post('/api/keys', { env: 'RUNWAY_API_KEY', value: RUNWAY });
    expect(runway.status, runway.text).toBe(200);
    finish();
    await expect.poll(async () => (await post('/api/keys/delete', { env: 'ANTHROPIC_API_KEY' })).status).toBe(200);
    expect((await hello())['llm']).toMatchObject({ configured: false });
  });

  it('after save and delete the key is in no answer, event, log line, film file or change log, and the keys file is gone', async () => {
    await start();
    const seen: string[] = [];
    seen.push((await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY })).text);
    seen.push((await post('/api/keys', { env: 'RUNWAY_API_KEY', value: RUNWAY })).text);
    seen.push((await get('/api/keys')).text, (await get('/api/state')).text, JSON.stringify(await hello()));
    seen.push((await post('/api/tool', { name: 'studio_scenes_get', args: {} })).text);
    seen.push((await post('/api/keys/delete', { env: 'ANTHROPIC_API_KEY' })).text);
    seen.push((await post('/api/keys/delete', { env: 'RUNWAY_API_KEY' })).text);
    for (const text of [...seen, logged.join('\n')]) {
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(RUNWAY);
    }
    for (const name of await readdir(b.dir, { recursive: true })) {
      const path = join(b.dir, String(name));
      if ((await stat(path)).isFile()) expect(await readFile(path, 'utf8'), path).not.toMatch(new RegExp(`${KEY}|${RUNWAY}`));
    }
    await expect(stat(file)).rejects.toThrow();
  });

  it('is not there when the server keeps no keys', async () => {
    srv = await createEditorServer({ store: b.store, agent: null });
    expect((await get('/api/keys')).status).toBe(404);
    expect((await post('/api/keys', { env: 'ANTHROPIC_API_KEY', value: KEY })).status).toBe(404);
    expect((await hello())['keysPanel']).toBe(false);
  });
});
