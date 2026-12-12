import { writeFile } from 'node:fs/promises';
import { request, type ClientRequest } from 'node:http';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorServer, type EditorServer } from '../src/server';
import { bench, type Bench } from './helpers';

// Every read stream the server opens is recorded, so a test can see whether it was closed; `failReads` makes the next one fail.
const spy = vi.hoisted(() => ({ made: [] as Readable[], failReads: false }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const { Readable: Stream } = await import('node:stream');
  return {
    ...actual,
    createReadStream: ((...args: Parameters<typeof actual.createReadStream>) => {
      const stream: Readable = spy.failReads
        ? new Stream({
            read() {
              this.destroy(new Error('the disk went away'));
            },
          })
        : actual.createReadStream(...args);
      spy.made.push(stream);
      return stream;
    }) as typeof actual.createReadStream,
  };
});

let b: Bench;
let srv: EditorServer;
beforeEach(async () => {
  spy.made.length = 0;
  spy.failReads = false;
  b = await bench();
  srv = await createEditorServer({ store: b.store, agent: null });
});
afterEach(async () => {
  await srv.close();
  await b.cleanup();
});

const HUNG = Symbol('hung');

function get(path: string, headers: Record<string, string> = {}, ms = 4000): Promise<{ status: number; body: string } | { error: string } | typeof HUNG> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      req.destroy();
      resolve(HUNG);
    }, ms);
    const done = (v: { status: number; body: string } | { error: string }): void => {
      clearTimeout(timer);
      resolve(v);
    };
    const req = request({ host: '127.0.0.1', port: srv.port, path, headers: { host: `127.0.0.1:${srv.port}`, ...headers } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => done({ status: res.statusCode ?? 0, body }));
      res.on('error', (e) => done({ error: e.message }));
      res.on('aborted', () => done({ error: 'aborted' }));
    });
    req.on('error', (e) => done({ error: e.message }));
    req.end();
  });
}

/** Starts a request and leaves its response unread, so most of a big file stays queued on the server's side. */
function stall(path: string, headers: Record<string, string> = {}): Promise<ClientRequest> {
  return new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port: srv.port, path, headers: { host: `127.0.0.1:${srv.port}`, ...headers } }, (res) => {
      res.pause();
      setTimeout(() => resolve(req), 200);
    });
    req.on('error', () => undefined);
    req.end();
  });
}

describe('editor /media/ streams', () => {
  it('ends the response when the file cannot be read, and goes on serving', async () => {
    await writeFile(join(b.dir, 'clip.mp4'), '0123456789');
    spy.failReads = true;
    const res = await get('/media/clip.mp4');
    expect(res).not.toBe(HUNG);
    expect(res).toHaveProperty('error');
    spy.failReads = false;
    expect(await get('/media/clip.mp4')).toEqual({ status: 200, body: '0123456789' });
  });

  it('closes the file when the client goes away mid-download', async () => {
    await writeFile(join(b.dir, 'big.mp4'), Buffer.alloc(16 * 1024 * 1024, 1));
    const req = await stall('/media/big.mp4');
    expect(spy.made).toHaveLength(1);
    expect(spy.made[0]?.destroyed).toBe(false); // still streaming to a client that stopped reading
    req.destroy();
    await vi.waitFor(() => expect(spy.made[0]?.destroyed).toBe(true), { timeout: 4000 });
  }, 15_000);

  it('closes every file of twenty abandoned seeks', async () => {
    await writeFile(join(b.dir, 'big.mp4'), Buffer.alloc(16 * 1024 * 1024, 1));
    const reqs: ClientRequest[] = [];
    for (let i = 0; i < 20; i += 1) reqs.push(await stall('/media/big.mp4', { range: 'bytes=0-4194303' }));
    expect(spy.made).toHaveLength(20);
    for (const req of reqs) req.destroy();
    await vi.waitFor(() => expect(spy.made.filter((s) => !s.destroyed)).toHaveLength(0), { timeout: 6000 });
  }, 20_000);
});
