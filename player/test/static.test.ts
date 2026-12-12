import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isLocalHost, isPrivatePath, staticHandler } from '../src/node/static.ts';

let root: string;
let server: Server;
let port: number;

/** A GET with a chosen `Host` header (fetch would not let a test set one). */
function get(path: string, host = `127.0.0.1:${port}`, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { host, ...headers } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'mml-static-'));
  writeFileSync(join(root, 'still.png'), 'png-bytes');
  mkdirSync(join(root, '.git'));
  writeFileSync(join(root, '.git', 'config'), '[remote "origin"]');
  writeFileSync(join(root, '.env'), 'ANTHROPIC_API_KEY=sk-test');
  mkdirSync(join(root, 'editor'));
  writeFileSync(join(root, 'editor', '.env.local'), 'ANTHROPIC_API_KEY=sk-test');
  mkdirSync(join(root, '.work'));
  writeFileSync(join(root, '.work', 'film.json'), '{"version":1}');
  const handler = staticHandler(root, '/repo/');
  server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end('next')));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});

describe('isLocalHost', () => {
  it('takes this machine by any of its names, with or without a port, and nothing else', () => {
    for (const host of ['localhost', 'localhost:5173', '127.0.0.1:9', '[::1]', '[::1]:5173']) expect(isLocalHost(host)).toBe(true);
    for (const host of [undefined, '', 'evil.example', 'evil.example:5173', 'localhost.evil.example', '127.0.0.1.nip.io']) {
      expect(isLocalHost(host)).toBe(false);
    }
  });
});

describe('isPrivatePath', () => {
  it('matches the git history and env files in any case, at any depth', () => {
    for (const rel of ['.git', '.GIT', ['.Git', 'config'].join(sep), ['a', '.git', 'config'].join(sep), '.env', '.ENV', '.Env.local', ['a', 'b', '.ENV.production'].join(sep)]) {
      expect(isPrivatePath(rel), rel).toBe(true);
    }
    for (const rel of ['still.png', 'gitlog.txt', 'a.git', ['a', 'env.txt'].join(sep), '']) expect(isPrivatePath(rel), rel).toBe(false);
  });
});

describe('staticHandler', () => {
  it('serves a file under the root, and a byte range of it', async () => {
    expect(await get('/repo/still.png')).toEqual({ status: 200, body: 'png-bytes' });
    expect((await get('/repo/still.png', undefined, { range: 'bytes=4-' })).body).toBe('bytes');
  });

  it('serves the editor films in .work: only the git history and env files are private', async () => {
    expect(await get('/repo/.work/film.json')).toEqual({ status: 200, body: '{"version":1}' });
  });

  it('answers another host with 403, so a page that rebinds its name to 127.0.0.1 reads nothing', async () => {
    const res = await get('/repo/still.png', `evil.example:${port}`);
    expect(res.status).toBe(403);
    expect(res.body).not.toContain('png-bytes');
  });

  it('never serves the git history or an env file, even to this machine', async () => {
    for (const path of ['/repo/.git/config', '/repo/.env', '/repo/editor/.env.local', '/repo/editor/%2Eenv.local']) {
      const res = await get(path);
      expect(res.status, path).toBe(403);
      expect(res.body, path).not.toContain('ANTHROPIC_API_KEY');
      expect(res.body, path).not.toContain('remote');
    }
  });

  it('does not care about the case of those names: a case-insensitive disk would serve them', async () => {
    for (const path of ['/repo/.GIT/config', '/repo/.Git/config', '/repo/.ENV', '/repo/.Env', '/repo/editor/.ENV.local', '/repo/editor/.Env.Local']) {
      const res = await get(path);
      expect(res.status, path).toBe(403);
      expect(res.body, path).not.toContain('ANTHROPIC_API_KEY');
      expect(res.body, path).not.toContain('remote');
    }
  });

  it('refuses a path that climbs out of the root', async () => {
    expect((await get('/repo/..%2F..%2Fetc%2Fhosts')).status).toBe(403);
  });

  it('leaves other paths to the next handler', async () => {
    expect(await get('/elsewhere.png')).toEqual({ status: 404, body: 'next' });
  });
});
