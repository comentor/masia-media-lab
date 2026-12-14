/**
 * Two editors started with `pnpm dev` on one machine: each finds its own HTTP port, and the hot-reload socket of each page has
 * to be on that port too. A fixed socket port (Vite's 24678) belongs to whichever editor started first; the second one's page
 * then fills the console with socket errors and never hears of a change.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachDevPage, lateMiddleware, type DevPage } from '../src/dev';
import { createEditorServer, type EditorServer } from '../src/server';
import { bench, type Bench } from './helpers';

interface Running {
  b: Bench;
  srv: EditorServer;
  page: DevPage;
}

async function start(): Promise<Running> {
  const b = await bench();
  const late = lateMiddleware();
  const srv = await createEditorServer({ store: b.store, agent: null, fallback: late.handle, log: () => undefined });
  const page = await attachDevPage(srv.server, { logLevel: 'silent' });
  late.set(page.middlewares);
  return { b, srv, page };
}

/** The first message on a hot-reload socket opened on `port`, or why it did not open. */
function hello(port: number, token: string): Promise<string> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${port}/?token=${encodeURIComponent(token)}`, 'vite-hmr');
    const done = (s: string): void => {
      clearTimeout(timer);
      if (ws.readyState === WebSocket.OPEN) ws.close();
      resolve(s);
    };
    const timer = setTimeout(() => done('no answer'), 5000);
    ws.onmessage = (e) => done(String(e.data));
    ws.onerror = () => done('the socket did not open');
  });
}

let one: Running;
let two: Running;

beforeAll(async () => {
  one = await start();
  two = await start();
}, 60_000);

afterAll(async () => {
  for (const r of [one, two]) {
    await r?.srv.close();
    await r?.page.close();
    await r?.b.cleanup();
  }
});

describe('the dev page of two editors at once', () => {
  it('serves each page its hot-reload socket on its own HTTP port', async () => {
    expect(one.srv.port).not.toBe(two.srv.port);
    for (const r of [one, two]) expect(JSON.parse(await hello(r.srv.port, r.page.token))).toMatchObject({ type: 'connected' });
  });

  it('answers 503 until the page is up, then passes requests on', async () => {
    const late = lateMiddleware();
    const b = await bench();
    const srv = await createEditorServer({ store: b.store, agent: null, fallback: late.handle, log: () => undefined });
    try {
      expect((await fetch(`${srv.url}/`)).status).toBe(503);
      late.set((_req, res) => res.writeHead(200).end('page'));
      const res = await fetch(`${srv.url}/`);
      expect([res.status, await res.text()]).toEqual([200, 'page']);
    } finally {
      await srv.close();
      await b.cleanup();
    }
  });
});
