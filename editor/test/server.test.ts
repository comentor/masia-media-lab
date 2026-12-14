import { request } from 'node:http';
import { Server as NetServer } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MODEL } from '../src/llm/loop';
import { createEditorServer, type EditorServer } from '../src/server';
import { OFF_HELP } from '../src/llm/modes';
import type { FilmStore } from '@masia-media-lab/studio-tools';
import { JsonFileStore } from '@masia-media-lab/studio-tools/json-file-store';
import type { PromptRunner } from '../src/llm/runner';
import { scripted } from './fake-client';
import { bench, film, type Bench } from './helpers';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

let b: Bench;
let srv: EditorServer | undefined;
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  await srv?.close();
  srv = undefined;
  await b.cleanup();
});

const parse = (text: string): Record<string, any> => {
  try {
    return JSON.parse(text) as Record<string, any>;
  } catch {
    return { text };
  }
};
const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`http://127.0.0.1:${srv!.port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: parse(text) };
};
const get = async (path: string) => {
  const res = await fetch(`http://127.0.0.1:${srv!.port}${path}`);
  return { status: res.status, body: parse(await res.text()) };
};

/** Read server-sent events until `until` says stop; returns what was seen. */
async function sse(until: (events: Array<{ event: string; data: any }>) => boolean, act?: () => Promise<void>) {
  const res = await fetch(`http://127.0.0.1:${srv!.port}/api/events`);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const seen: Array<{ event: string; data: any }> = [];
  let buffer = '';
  let acted = false;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value);
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) seen.push({ event, data: JSON.parse(data) });
    }
    if (!acted && seen.some((e) => e.event === 'spec') && act) {
      acted = true;
      await act();
    }
    if (until(seen)) break;
  }
  await reader.cancel();
  return seen;
}

describe('editor server, no API key', () => {
  beforeEach(async () => {
    srv = await createEditorServer({ store: b.store, agent: null, reseed: async () => film() });
  });

  it('serves the state: the film, the change log, the tool list and the no-key help', async () => {
    const { status, body } = await get('/api/state');
    expect(status).toBe(200);
    expect(body['spec'].title).toBe(film().title);
    expect(body['llm']).toEqual({ configured: false, mode: 'off', label: 'off', help: OFF_HELP });
    expect(body['tools'].length).toBeGreaterThanOrEqual(5);
  });

  it('answers a prompt with how to set a key, and nothing fails', async () => {
    const { status, body } = await post('/api/prompt', { prompt: 'make scene 2 shorter' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: false, configured: false });
    expect(body['help']).toContain('ANTHROPIC_API_KEY');
    expect(await b.version()).toBe(0);
  });

  it('runs a tool call from the page, logged as the UI', async () => {
    const { body } = await post('/api/tool', { name: 'studio_scene_park', args: { scene: 's02', parked: true, expectedDraftVersion: 0 } });
    expect(body['result']).toMatchObject({ success: true, draftVersion: 1 });
    expect((await b.store.readLog()).at(-1)).toMatchObject({ actor: 'ui', tool: 'studio_scene_park' });
  });

  it('refuses a stale page edit as an answer', async () => {
    await b.call('studio_scene_set', { scene: 's01', title: 'moved on' });
    const { body } = await post('/api/tool', { name: 'studio_scene_set', args: { scene: 's01', title: 'late', expectedDraftVersion: 0 } });
    expect(body['result']).toMatchObject({ success: false, stale: true });
  });

  it('pushes a spec event when ANOTHER process edits the file', async () => {
    const seen = await sse(
      (events) => events.some((e) => e.event === 'spec' && e.data.draft.version === 1),
      async () => {
        const other = new JsonFileStore(b.store.path);
        const spec = (await other.read()).spec;
        await other.write({ ...spec, title: 'edited elsewhere', draft: { version: 1 } }, 0);
      },
    );
    const last = [...seen].reverse().find((e) => e.event === 'spec');
    expect(last?.data).toMatchObject({ title: 'edited elsewhere', draft: { version: 1 } });
  });

  it('resets the demo film and empties the log', async () => {
    await b.call('studio_scene_park', { scene: 's01', parked: true });
    const { body } = await post('/api/reset', {});
    expect(body).toEqual({ ok: true });
    expect((await b.spec()).scenes[0]!.parked).toBe(false);
    expect(await b.store.readLog()).toEqual([]);
  });

  it('only talks to the loopback interface: a foreign Host or Origin is refused', async () => {
    const forged = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: srv!.port, path: '/api/state', headers: { host: 'evil.example' } }, (res) => resolve(res.statusCode ?? 0));
      req.on('error', reject);
      req.end();
    });
    expect(forged).toBe(403);
    const cross = await post('/api/tool', { name: 'studio_scenes_get', args: {} }, { origin: 'http://evil.example' });
    expect(cross.status).toBe(403);
    // A sandboxed frame or a file page sends `Origin: null`: foreign, not a crash.
    expect((await post('/api/tool', { name: 'studio_scenes_get', args: {} }, { origin: 'null' })).status).toBe(403);
  });

  it('answers a request it cannot read with 400 or 413, not 500', async () => {
    const raw = (body: string) => fetch(`http://127.0.0.1:${srv!.port}/api/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const broken = await raw('{"name": ');
    expect(broken.status).toBe(400);
    expect(((await broken.json()) as Record<string, unknown>)['error']).toMatch(/not valid JSON/);
    expect((await raw(JSON.stringify({ name: 'studio_scenes_get', pad: 'x'.repeat(300_000) }))).status).toBe(413);
  });

  it('answers 413 to a body that is still being sent far over the limit, and lets the client finish sending it', async () => {
    // a client that streams its body (an upload, a script) is still writing when the limit is hit: if the server cuts the
    // connection, the answer may never arrive (ECONNRESET / EPIPE on the client) however good the 413 was
    const seen = await new Promise<{ status: number; body: string; errors: string[]; finished: boolean }>((resolve) => {
      const out = { status: 0, body: '', errors: [] as string[], finished: false };
      const req = request(
        { host: '127.0.0.1', port: srv!.port, path: '/api/tool', method: 'POST', headers: { 'content-type': 'application/json' } },
        (res) => {
          out.status = res.statusCode ?? 0;
          res.on('data', (c: Buffer) => (out.body += c.toString()));
          // the answer is complete: give a late reset a moment to show itself
          res.on('end', () => setTimeout(() => resolve(out), 300));
        },
      );
      req.on('error', (err: NodeJS.ErrnoException) => {
        out.errors.push(err.code ?? err.message);
        setTimeout(() => resolve(out), 50);
      });
      req.on('finish', () => (out.finished = true));
      const chunk = Buffer.alloc(64 * 1024, 120);
      let sent = 0;
      const pump = (): void => {
        while (sent < 16 * 1024 * 1024) {
          sent += chunk.length;
          if (!req.write(chunk)) return void req.once('drain', pump);
        }
        req.end();
      };
      req.write('{"name":"studio_scenes_get","pad":"');
      pump();
    });
    expect(seen).toMatchObject({ status: 413, errors: [], finished: true });
    expect(seen.body).toMatch(/too large/);
    // the server is still there for the next request
    expect((await post('/api/tool', { name: 'studio_scenes_get', args: {} })).status).toBe(200);
  });

  it('answers 400, not 500, to a body that is valid JSON but not an object', async () => {
    const raw = (body: string) => fetch(`http://127.0.0.1:${srv!.port}/api/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    for (const body of ['null', '[]', '5', '\"text\"', 'true']) {
      const res = await raw(body);
      expect(res.status, body).toBe(400);
      expect(((await res.json()) as Record<string, unknown>)['error']).toMatch(/JSON object/);
    }
    // the other endpoints read the same body
    for (const path of ['/api/prompt', '/api/stop', '/api/reset']) {
      const res = await fetch(`http://127.0.0.1:${srv!.port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' });
      expect(res.status, path).toBe(400);
    }
  });

  it('refuses a non-JSON POST and an empty prompt, and 404s an unknown endpoint', async () => {
    const res = await fetch(`http://127.0.0.1:${srv!.port}/api/tool`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
    expect(res.status).toBe(415);
    expect((await post('/api/prompt', { prompt: '  ' })).status).toBe(400);
    expect((await get('/api/nothing')).status).toBe(404);
  });
});

describe('editor server on a film file that is not the demo (no reseed given)', () => {
  beforeEach(async () => {
    srv = await createEditorServer({ store: b.store, agent: null });
  });

  it('answers a reset with 409 and a help line, and leaves the film file and the change log as they were', async () => {
    await b.call('studio_scene_park', { scene: 's01', parked: true });
    const fileBefore = await readFile(b.store.path, 'utf8');
    const logBefore = await readFile(b.store.logPath, 'utf8').catch(() => '');
    const { status, body } = await post('/api/reset', {});
    expect(status).toBe(409);
    expect(body['ok']).toBe(false);
    expect(body['help']).toMatch(/your own film file/);
    expect(body['help']).toMatch(/--spec or MML_FILM_SPEC/);
    expect(await readFile(b.store.path, 'utf8')).toBe(fileBefore);
    expect(await readFile(b.store.logPath, 'utf8').catch(() => '')).toBe(logBefore);
    expect((await b.spec()).scenes[0]!.parked).toBe(true);
    expect((await b.store.readLog()).map((e) => e.tool)).toEqual(['studio_scene_park']);
    expect(await readdir(b.dir)).not.toContain('media');
  });

  it('tells the page the reset is not on offer, and that it is on offer when a reseed is given', async () => {
    expect((await get('/api/state')).body['canReset']).toBe(false);
    await srv!.close();
    srv = await createEditorServer({ store: b.store, agent: null, reseed: async () => film() });
    expect((await get('/api/state')).body['canReset']).toBe(true);
    const seen = await sse((events) => events.some((e) => e.event === 'hello'));
    expect(seen.find((e) => e.event === 'hello')?.data).toMatchObject({ canReset: true });
  });
});

describe('the film a reset puts back', () => {
  it('tells the page the engine params of the film the draft was opened from: the film file as it was at start, unmoved by edits', async () => {
    srv = await createEditorServer({ store: b.store, agent: null });
    const first = (await get('/api/state')).body['filmParams'];
    expect(first['s01']['stars-near']).toEqual({ count: 90, seed: 12, twinkle: 0.2, drift: 0.02, color: '#cfe3ff' });
    expect(first['s04']['island']).toMatchObject({ order: 3, drawOnMs: 3500 });
    // an edit moves the draft, not the film a reset puts back
    const p = await b.call('studio_engine_params_set', { scene: 's01', layer: 'stars-near', params: { count: 40 } });
    await b.call('studio_engine_params_set', { scene: 's01', layer: 'stars-near', params: { count: 40 }, apply: true, planHash: p['planHash'] });
    expect((await b.spec()).scenes[0]!.layers.find((l) => l.id === 'stars-near')!.params!['count']).toBe(40);
    expect((await get('/api/state')).body['filmParams']['s01']['stars-near']['count']).toBe(90);
    const seen = await sse((events) => events.some((e) => e.event === 'hello'));
    expect(seen.find((e) => e.event === 'hello')?.data['filmParams']['s01']['stars-near']['count']).toBe(90);
  });

  it("takes the film it is given: the demo's own source, not its working copy", async () => {
    const source = film();
    source.scenes[0]!.layers.find((l) => l.id === 'stars-near')!.params!['count'] = 7;
    srv = await createEditorServer({ store: b.store, agent: null, base: source });
    expect((await get('/api/state')).body['filmParams']['s01']['stars-near']['count']).toBe(7);
  });
});

describe('editor server with a scripted model', () => {
  it('runs a prompt: streams the steps, edits the film, logs the answer', async () => {
    const client = scripted([{ calls: [{ name: 'studio_scene_set', input: { scene: 's03', title: 'Bam!', expectedDraftVersion: 0 } }] }, { text: 'Renamed s03.' }]);
    srv = await createEditorServer({ store: b.store, agent: { client, model: DEFAULT_MODEL } });
    const seen = await sse(
      (events) => events.some((e) => e.event === 'run' && e.data.type === 'done'),
      async () => {
        const { body } = await post('/api/prompt', { prompt: 'rename scene 3 to Bam!' });
        expect(body['ok']).toBe(true);
      },
    );
    const runTypes = seen.filter((e) => e.event === 'run').map((e) => e.data.type);
    expect(runTypes).toEqual(['start', 'tool_call', 'tool_result', 'text', 'done']);
    expect((await b.spec()).scenes[2]!.title).toBe('Bam!');
    await vi.waitFor(async () => {
      expect((await b.store.readLog()).map((e) => e.tool)).toEqual(['(prompt)', 'studio_scene_set', '(answer)']);
    });
    const hello = await get('/api/state');
    expect(hello.body['llm']).toEqual({ configured: true, mode: 'api', label: DEFAULT_MODEL });
  });
});

describe('editor server media route', () => {
  beforeEach(async () => {
    srv = await createEditorServer({ store: b.store, agent: null });
  });

  it('serves a file that sits next to the film, with byte ranges', async () => {
    await writeFile(join(b.dir, 'clip.mp4'), '0123456789');
    const whole = await fetch(`http://127.0.0.1:${srv!.port}/media/clip.mp4`);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(await whole.text()).toBe('0123456789');
    const part = await fetch(`http://127.0.0.1:${srv!.port}/media/clip.mp4`, { headers: { range: 'bytes=2-5' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await part.text()).toBe('2345');
    const tail = await fetch(`http://127.0.0.1:${srv!.port}/media/clip.mp4`, { headers: { range: 'bytes=-3' } });
    expect(await tail.text()).toBe('789');
  });

  it('does not serve anything outside the film folder, or what is not there', async () => {
    for (const path of ['/media/missing.png', '/media/..%2Fsecret.txt', '/media/%2e%2e/%2e%2e/etc/hosts', '/media/']) {
      const res = await fetch(`http://127.0.0.1:${srv!.port}${path}`);
      expect(res.status, path).toBe(404);
    }
    expect((await fetch(`http://127.0.0.1:${srv!.port}/media/%E0%A4%A.png`)).status).toBe(400);
  });

  it('never serves an env file or the git history from the film folder', async () => {
    await writeFile(join(b.dir, '.env'), 'ANTHROPIC_API_KEY=sk-test');
    await mkdir(join(b.dir, '.git'), { recursive: true });
    await writeFile(join(b.dir, '.git', 'config'), '[remote "origin"]');
    for (const path of ['/media/.env', '/media/%2Eenv', '/media/.git/config']) {
      const res = await fetch(`http://127.0.0.1:${srv!.port}${path}`);
      expect(res.status, path).toBe(403);
      expect(await res.text(), path).not.toMatch(/ANTHROPIC_API_KEY|remote/);
    }
  });
});

describe('editor server media route, other cases of a private name', () => {
  it('refuses .GIT and .ENV in any case: a case-insensitive disk would serve them', async () => {
    srv = await createEditorServer({ store: b.store, agent: null });
    await writeFile(join(b.dir, '.env'), 'ANTHROPIC_API_KEY=sk-test');
    await mkdir(join(b.dir, '.git'), { recursive: true });
    await writeFile(join(b.dir, '.git', 'config'), '[remote "origin"]');
    for (const path of ['/media/.ENV', '/media/.Env', '/media/.GIT/config', '/media/.Git/config', '/media/%2EENV']) {
      const res = await fetch(`http://127.0.0.1:${srv!.port}${path}`);
      expect(res.status, path).toBe(403);
      expect(await res.text(), path).not.toMatch(/ANTHROPIC_API_KEY|remote/);
    }
  });
});

describe('editor server media route, the other spellings of a private name', () => {
  const secrets = /ANTHROPIC_API_KEY|remote|outside-secret/;
  const seed = async (): Promise<void> => {
    srv = await createEditorServer({ store: b.store, agent: null });
    await writeFile(join(b.dir, '.env'), 'ANTHROPIC_API_KEY=sk-test');
    await mkdir(join(b.dir, '.git'), { recursive: true });
    await writeFile(join(b.dir, '.git', 'config'), '[remote "origin"]');
  };
  const status = async (path: string): Promise<{ status: number; text: string }> => {
    const res = await fetch(`http://127.0.0.1:${srv!.port}${path}`);
    return { status: res.status, text: await res.text() };
  };

  it('refuses a trailing dot or space and a stream name: Windows opens .git. and .env::$DATA as the real files', async () => {
    await seed();
    for (const path of ['/media/.git./config', '/media/.git%20/config', '/media/.env%20', '/media/.env.', '/media/.env::%24DATA', '/media/.git::%24INDEX_ALLOCATION/config']) {
      const res = await status(path);
      expect(res.status, path).toBe(403);
      expect(res.text, path).not.toMatch(secrets);
    }
  });

  it('judges a file by where it really is: a link into .git or out of the film folder is refused, a link inside is served', async (ctx) => {
    await seed();
    const outside = await mkdtemp(join(tmpdir(), 'mml-editor-out-'));
    await writeFile(join(outside, 'secret.txt'), 'outside-secret');
    await mkdir(join(b.dir, 'clips'));
    await writeFile(join(b.dir, 'clips', 'a.txt'), 'inside-ok');
    const links = ['gitlink', 'outlink', 'cliplink'].map((name) => join(b.dir, name));
    try {
      await symlink(join(b.dir, '.git'), links[0]!, 'junction');
      await symlink(outside, links[1]!, 'junction');
      await symlink(join(b.dir, 'clips'), links[2]!, 'junction');
    } catch {
      await rm(outside, { recursive: true, force: true });
      return ctx.skip(); // this account may not make links here
    }
    try {
      for (const path of ['/media/gitlink/config', '/media/outlink/secret.txt']) {
        const res = await status(path);
        expect(res.status, path).toBe(403);
        expect(res.text, path).not.toMatch(secrets);
      }
      expect(await status('/media/cliplink/a.txt')).toEqual({ status: 200, text: 'inside-ok' });
    } finally {
      for (const link of links) await rm(link, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === 'win32')('refuses the 8.3 short name of .git, which is no name the check could read', async (ctx) => {
    await seed();
    let short = '';
    try {
      short = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:MML_DIR).ShortName'], {
        env: { ...process.env, MML_DIR: join(b.dir, '.git') },
        encoding: 'utf8',
      }).trim();
    } catch {
      return ctx.skip();
    }
    if (!/~\d/.test(short) || short.toLowerCase() === basename(join(b.dir, '.git')).toLowerCase()) return ctx.skip(); // 8.3 names are switched off on this volume
    const res = await status(`/media/${short}/config`);
    expect(res.status, short).toBe(403);
    expect(res.text).not.toMatch(secrets);
  });
});

describe('editor server with another prompt runner (Claude Code over MCP)', () => {
  const runner = (calls: string[] = []): PromptRunner => ({
    mode: 'cli',
    label: 'Claude Code',
    async run({ prompt, runId, onEvent }) {
      calls.push(prompt);
      onEvent({ type: 'start', runId, prompt, model: 'Claude Code' });
      onEvent({ type: 'text', runId, delta: 'Parked it.' });
      onEvent({ type: 'done', runId, stopReason: 'end_turn', turns: 2, usage: { input: 0, output: 0 }, costUsd: 0.02 });
    },
  });

  it('says which mode is active and offers the prompts written for this film', async () => {
    srv = await createEditorServer({ store: b.store, agent: null, runner: runner(), suggestions: ['Park the last scene.', 'Swap scenes 1 and 2.'] });
    const { body } = await get('/api/state');
    expect(body['llm']).toEqual({ configured: true, mode: 'cli', label: 'Claude Code' });
    expect(body['suggestions']).toEqual(['Park the last scene.', 'Swap scenes 1 and 2.']);
  });

  it('runs a prompt through it, streams its events and logs the prompt and the answer', async () => {
    const calls: string[] = [];
    srv = await createEditorServer({ store: b.store, agent: null, runner: runner(calls) });
    const seen = await sse(
      (events) => events.some((e) => e.event === 'run' && e.data.type === 'done'),
      async () => {
        expect((await post('/api/prompt', { prompt: 'park the last scene' })).body['ok']).toBe(true);
      },
    );
    expect(calls).toEqual(['park the last scene']);
    expect(seen.filter((e) => e.event === 'run').map((e) => e.data.type)).toEqual(['start', 'text', 'done']);
    await vi.waitFor(async () => {
      expect((await b.store.readLog()).map((e) => e.tool)).toEqual(['(prompt)', '(answer)']);
    });
  });

  it('frees the prompt box when the prompt cannot be logged, so the next prompt still runs', async () => {
    let fail = true;
    const store = Object.create(b.store) as FilmStore;
    store.appendLog = async (entry) => {
      if (fail) {
        fail = false;
        throw new Error('The film file is locked by another writer.');
      }
      return b.store.appendLog(entry);
    };
    srv = await createEditorServer({ store, agent: null, runner: runner() });
    expect((await post('/api/prompt', { prompt: 'park the last scene' })).status).toBe(500);
    expect((await post('/api/prompt', { prompt: 'park the last scene' })).body['ok']).toBe(true);
    // The run goes on after the answer; let it log its prompt and answer before the folder is removed.
    await vi.waitFor(async () => {
      expect((await b.store.readLog()).map((e) => e.tool)).toEqual(['(prompt)', '(answer)']);
    });
  });

  it('starts the conversation over when the demo film is put back, so the model cannot answer from the old film', async () => {
    let forgotten = 0;
    srv = await createEditorServer({ store: b.store, agent: null, runner: { ...runner(), forget: async () => void forgotten++ }, reseed: async () => film() });
    expect((await post('/api/reset', {})).body).toEqual({ ok: true });
    expect(forgotten).toBe(1);
  });

  it('when no runner is available, says what the person has to run, as it was told to', async () => {
    srv = await createEditorServer({ store: b.store, agent: null, runner: null, offHelp: 'Run: claude' });
    const { body } = await get('/api/state');
    expect(body['llm']).toEqual({ configured: false, mode: 'off', label: 'off', help: 'Run: claude' });
    expect((await post('/api/prompt', { prompt: 'x' })).body).toMatchObject({ ok: false, help: 'Run: claude' });
  });

  it('tries the next port when the first is taken, only when asked to', async () => {
    srv = await createEditorServer({ store: b.store, agent: null });
    const taken = srv.port;
    const other = await bench();
    await expect(createEditorServer({ store: other.store, agent: null, port: taken })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    const next = await createEditorServer({ store: other.store, agent: null, port: taken, portTries: 5 });
    expect(next.port).toBeGreaterThan(taken);
    expect(next.port).toBeLessThan(taken + 5);
    await next.close();
    await other.cleanup();
  });

  describe('a port that answers EACCES (Windows keeps excluded ranges, Hyper-V and WinNAT, and answers so there)', () => {
    /** Make `listen` refuse the ports in `refused` the way the system does; every other port is really bound. */
    const refusing = (refused: (port: number) => boolean, code = 'EACCES') => {
      const real = NetServer.prototype.listen;
      const asked: number[] = [];
      vi.spyOn(NetServer.prototype, 'listen').mockImplementation(function (this: NetServer, ...args: unknown[]) {
        const port = args[0] as number;
        asked.push(port);
        if (!refused(port)) return (real as (...a: unknown[]) => NetServer).apply(this, args);
        process.nextTick(() => this.emit('error', Object.assign(new Error(`listen ${code} 127.0.0.1:${port}`), { code, syscall: 'listen' })));
        return this;
      } as typeof NetServer.prototype.listen);
      return asked;
    };

    /** A port number that is free right now. */
    const freePort = async (): Promise<number> => {
      const probe = await createEditorServer({ store: b.store, agent: null });
      const { port } = probe;
      await probe.close();
      return port;
    };

    afterEach(() => vi.restoreAllMocks());

    it('is skipped like a port in use, when more tries were asked for', async () => {
      const first = await freePort();
      const asked = refusing((port) => port === first);
      srv = await createEditorServer({ store: b.store, agent: null, port: first, portTries: 4 });
      expect(asked[0]).toBe(first);
      expect(srv.port).toBeGreaterThan(first);
      expect(srv.port).toBeLessThan(first + 4);
    });

    it('still fails with the real error for one explicit port', async () => {
      const first = await freePort();
      const asked = refusing(() => true);
      await expect(createEditorServer({ store: b.store, agent: null, port: first })).rejects.toMatchObject({ code: 'EACCES' });
      expect(asked).toEqual([first]);
    });

    it('fails with the real error when every port that was allowed is refused', async () => {
      const first = await freePort();
      const asked = refusing(() => true);
      await expect(createEditorServer({ store: b.store, agent: null, port: first, portTries: 3 })).rejects.toMatchObject({ code: 'EACCES' });
      expect(asked).toEqual([first, first + 1, first + 2]);
    });

    it('does not go on past an error that is no sign of a port in use', async () => {
      const first = await freePort();
      const asked = refusing(() => true, 'EADDRNOTAVAIL');
      await expect(createEditorServer({ store: b.store, agent: null, port: first, portTries: 3 })).rejects.toMatchObject({ code: 'EADDRNOTAVAIL' });
      expect(asked).toEqual([first]);
    });
  });
});
