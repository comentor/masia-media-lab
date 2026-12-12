import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type ClientRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { staticHandler } from '../src/node/static.ts';

// Every read stream the handler opens is recorded, so a test can see whether it was closed; `failReads` makes the next one fail.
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

let root: string;
let server: Server;
let port: number;
const BIG = 16 * 1024 * 1024;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'mml-static-streams-'));
  writeFileSync(join(root, 'empty.mp4'), '');
  writeFileSync(join(root, 'small.txt'), 'hello');
  writeFileSync(join(root, 'big.bin'), Buffer.alloc(BIG, 1));
  const handler = staticHandler(root, '/repo/');
  server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end('next')));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  spy.made.length = 0;
  spy.failReads = false;
});

const HUNG = Symbol('hung');

/** One request; resolves with how it ended. A hung server shows up as HUNG, not as a test that never returns. */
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
    const req = request({ host: '127.0.0.1', port, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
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

describe('an empty file', () => {
  it('is an empty 200, not a crash', async () => {
    expect(await get('/repo/empty.mp4')).toEqual({ status: 200, body: '' });
  });

  it('answers a range request on it with 416', async () => {
    for (const range of ['bytes=0-', 'bytes=0-9', 'bytes=-5']) expect(await get('/repo/empty.mp4', { range }), range).toEqual({ status: 416, body: '' });
  });

  it('keeps serving afterwards', async () => {
    await get('/repo/empty.mp4');
    expect(await get('/repo/small.txt')).toEqual({ status: 200, body: 'hello' });
  });
});

describe('a file that cannot be read to the end', () => {
  it('ends the response when the read fails, and the server goes on', async () => {
    spy.failReads = true;
    const res = await get('/repo/small.txt');
    expect(res).not.toBe(HUNG);
    expect(res).toHaveProperty('error');
    spy.failReads = false;
    expect(await get('/repo/small.txt')).toEqual({ status: 200, body: 'hello' });
  });

  it('closes the file when the client goes away mid-download', async () => {
    let req!: ClientRequest;
    await new Promise<void>((resolve, reject) => {
      req = request({ host: '127.0.0.1', port, path: '/repo/big.bin', headers: { host: `127.0.0.1:${port}` } }, (res) => {
        res.pause(); // read nothing: the server's side backs up with most of the file still unread
        setTimeout(resolve, 300);
      });
      req.on('error', () => undefined);
      req.on('error', reject);
      req.end();
    }).catch(() => undefined);
    expect(spy.made).toHaveLength(1);
    expect(spy.made[0]?.destroyed).toBe(false); // still streaming to a client that stopped reading
    req.destroy();
    await vi.waitFor(() => expect(spy.made[0]?.destroyed).toBe(true), { timeout: 4000 });
  }, 15_000);

  it('closes every file of twenty abandoned downloads', async () => {
    const reqs: ClientRequest[] = [];
    for (let i = 0; i < 20; i += 1) {
      await new Promise<void>((resolve) => {
        const req = request({ host: '127.0.0.1', port, path: '/repo/big.bin', headers: { host: `127.0.0.1:${port}`, range: 'bytes=0-4194303' } }, (res) => {
          res.pause();
          resolve();
        });
        req.on('error', () => undefined);
        req.end();
        reqs.push(req);
      });
    }
    expect(spy.made).toHaveLength(20);
    for (const req of reqs) req.destroy();
    await vi.waitFor(() => expect(spy.made.filter((s) => !s.destroyed)).toHaveLength(0), { timeout: 6000 });
  }, 20_000);
});
