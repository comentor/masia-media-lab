/**
 * The Blender panel's server side, with a renderer of the test's own (no Docker): which frame of which path a layer's Blender
 * viewer asks for at the playhead, what the panel is told when Docker or the image is missing, and the sandboxed folder of a
 * layer's own page viewer. The real container is covered by blender/'s opt-in tests.
 */
import { request } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { planBlenderFrame } from '../src/blender-frame';
import { createEditorServer, type EditorServer } from '../src/server';
import { bench, type Bench } from './helpers';
import { fakeRenderer, withViewers } from './viewer-film';

describe('planBlenderFrame', () => {
  it('takes the layer second at the playhead as the path second, the path from the viewer, sampled at 30 fps with its lens', () => {
    const plan = planBlenderFrame(withViewers(), 's01', 'isle', 3_000, ['island']);
    expect(plan).toMatchObject({ ok: true, scene: 'island', atS: 2, pathName: 'view-isle' });
    if (!plan.ok) throw new Error('no plan');
    expect(plan.path!.fps).toBe(30);
    expect(plan.path!.frames).toHaveLength(121);
    expect(plan.path!.frames[0]).toMatchObject({ fovDeg: 58.7155, shiftY: -0.04 });
    // before the layer starts: its first second
    expect(planBlenderFrame(withViewers(), 's01', 'isle', 0, ['island'])).toMatchObject({ atS: 0 });
  });

  it('refuses a layer without a Blender viewer, a scene no package declares, and a playhead that is not a number', () => {
    expect(planBlenderFrame(withViewers(), 's01', 'web', 0, ['island'])).toMatchObject({ ok: false, status: 400 });
    expect(planBlenderFrame(withViewers(), 's01', 'nope', 0, ['island'])).toMatchObject({ ok: false, status: 404 });
    expect(planBlenderFrame(withViewers(), 's01', 'isle', 0, [])).toMatchObject({ ok: false, error: expect.stringContaining('No package renders the Blender scene "island"') });
    expect(planBlenderFrame(withViewers(), 's01', 'isle', Number.NaN, ['island'])).toMatchObject({ ok: false, status: 400 });
  });
});

describe('POST /api/blender/frame and /layer-viewers/', () => {
  let b: Bench;
  let srv: EditorServer;
  let fake: ReturnType<typeof fakeRenderer>;
  beforeEach(async () => {
    b = await bench(withViewers());
    fake = fakeRenderer();
    srv = await createEditorServer({ store: b.store, agent: null, sceneRenderer: null, blenderRenderer: fake });
  });
  afterEach(async () => {
    await srv.close();
    await b.cleanup();
  });

  const post = async (body: unknown): Promise<{ status: number; body: Record<string, any> }> => {
    const res = await fetch(`${srv.url}/api/blender/frame`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  /** A GET with the Origin header a browser sends (a sandboxed page sends "null"). */
  const getWith = (path: string, origin: string, method = 'GET'): Promise<{ status: number; headers: Record<string, unknown>; body: string }> =>
    new Promise((ok, fail) => {
      const req = request(`${srv.url}${path}`, { method, headers: { origin, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) } }, (res) => {
        let body = '';
        res.on('data', (d: Buffer) => (body += d.toString()));
        res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      req.on('error', fail);
      req.end(method === 'POST' ? JSON.stringify({ name: 'studio_scenes_get', args: {} }) : undefined);
    });

  it('renders the frame at the playhead at preview quality and answers it with the time it took', async () => {
    const r = await post({ scene: 's01', layer: 'isle', atMs: 3_000 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, seconds: 1.5, frame: 60, atS: 2, path: 'view-isle', size: '960x540', samples: 8 });
    expect(r.body['image']).toMatch(/^data:image\/png;base64,iVBOR/);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({ scene: 'island', atS: 2, width: 960, height: 540, samples: 8 });
  });

  it('says what is missing and the command to run when Docker or the image is not there, and renders nothing', async () => {
    fake.ready = { ok: false, reason: 'Docker is not installed: there is no `docker` command on PATH.', run: 'start Docker, then build the image once: corepack pnpm --filter @masia-media-lab/blender render -- --only 0' };
    const r = await post({ scene: 's01', layer: 'isle', atMs: 0 });
    expect(r.body).toEqual({ ok: false, reason: fake.ready.reason, run: fake.ready.run });
    expect(fake.calls).toEqual([]);
  });

  it('answers a bad request with its status: a layer without a Blender viewer, no layer', async () => {
    expect((await post({ scene: 's01', layer: 'web', atMs: 0 })).status).toBe(400);
    expect((await post({ scene: 's01', layer: 'gone', atMs: 0 })).status).toBe(404);
  });

  it("serves a layer's folder to its sandboxed page, and nothing else to an opaque origin", async () => {
    await mkdir(join(b.dir, 'viewers', 'web'), { recursive: true });
    await writeFile(join(b.dir, 'viewers', 'web', 'index.html'), '<!doctype html><p>web</p>');
    const page = await getWith('/layer-viewers/s01/web/', 'null');
    expect(page.status).toBe(200);
    expect(page.headers['content-security-policy']).toBe('sandbox allow-scripts allow-pointer-lock allow-downloads');
    expect(page.body).toContain('web');
    expect((await getWith('/layer-viewers/s01/web/../../film.json', 'null')).status).not.toBe(200);
    // the same opaque origin may not read the film or call a tool
    expect((await getWith('/api/state', 'null')).status).toBe(403);
    expect((await getWith('/api/tool', 'null', 'POST')).status).toBe(403);
    expect((await getWith('/media/film.json', 'null')).status).toBe(403);
  });
});
