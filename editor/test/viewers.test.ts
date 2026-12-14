import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAGES_BASE, VIEWERS_PATH, VIEWER_SOURCES, serveViewer, viewerLinks } from '../src/viewers';

/** What a request under /viewers/ answers: the status, the headers, the body. */
async function get(rest: string, repo: string): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  const out = { status: 0, headers: {} as Record<string, string>, body: '' };
  const res = {
    writeHead(status: number, headers: Record<string, string> = {}) {
      out.status = status;
      out.headers = headers;
      return res;
    },
    end(body?: string | Buffer) {
      out.body = body === undefined ? '' : body.toString();
      return res;
    },
  };
  await serveViewer(res as unknown as ServerResponse, rest, repo);
  return out;
}

describe('the engine viewers the editor serves', () => {
  let repo: string;
  beforeAll(async () => {
    repo = await mkdtemp(join(tmpdir(), 'lab-viewers-'));
    // a built island viewer: the folder its package's build writes
    await mkdir(join(repo, 'island', 'dist', 'viewer', 'assets'), { recursive: true });
    await writeFile(join(repo, 'island', 'dist', 'viewer', 'index.html'), '<!doctype html><script src="./main.js"></script>');
    await writeFile(join(repo, 'island', 'dist', 'viewer', 'main.js'), 'export {};');
    await writeFile(join(repo, 'island', 'dist', 'viewer', 'assets', 'index.html'), 'nested');
    await writeFile(join(repo, 'secret.txt'), 'outside');
  });
  afterAll(() => rm(repo, { recursive: true, force: true }));

  it('links the island and the city of scenes 7 and 12 to the local viewer and to the published one', () => {
    expect(viewerLinks('island')).toEqual({ local: `${VIEWERS_PATH}island/`, pages: `${PAGES_BASE}island/` });
    expect(viewerLinks('city')).toEqual({ local: `${VIEWERS_PATH}city/`, pages: `${PAGES_BASE}city/` });
    expect(viewerLinks('sphere')).toEqual({ local: `${VIEWERS_PATH}sphere/` });
    expect(viewerLinks('papyrus')).toBeNull();
    expect(Object.keys(VIEWER_SOURCES).sort()).toEqual(['city', 'island', 'pickup', 'sphere']);
  });

  it('serves a built viewer: its page, its files with their type, a folder by its index', async () => {
    const page = await get('island/', repo);
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/^text\/html/);
    expect(page.body).toContain('./main.js');
    const js = await get('island/main.js', repo);
    expect(js.headers['content-type']).toMatch(/^text\/javascript/);
    expect((await get('island/assets', repo)).body).toBe('nested');
  });

  it('adds the slash the relative paths need, and answers 404 for any other package, file or path out of the folder', async () => {
    expect(await get('island', repo)).toMatchObject({ status: 301, headers: { location: `${VIEWERS_PATH}island/` } });
    expect((await get('papyrus/', repo)).status).toBe(404);
    expect((await get('', repo)).status).toBe(404);
    expect((await get('island/nope.js', repo)).status).toBe(404);
    expect((await get('island/../../../secret.txt', repo)).status).toBe(404);
    expect((await get('island/%2e%2e%2f%2e%2e%2f%2e%2e%2fsecret.txt', repo)).status).toBe(404);
    expect((await get('island/%E0%A4%A', repo)).status).toBe(400);
  });

  it('says where the published viewer is when the local one does not build', async () => {
    // no city in this folder: its build script is not there, so the build fails
    const res = await get('city/', repo);
    expect(res.status).toBe(500);
    expect(res.body).toContain('did not build');
    expect(res.body).toContain(`${PAGES_BASE}city/`);
  });
});
