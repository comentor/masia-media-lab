/**
 * "Render scene" end to end: `studio_scene_render` with the renderer the editor registers (`exportSceneRenderer`), so the film
 * export runs in a child process on a copy of the draft, its frame counts come back as progress, and the video lands in the film's
 * folder as a new parked layer and artifact. Needs Chromium and ffmpeg; skips without them unless MML_REQUIRE_RENDER is set.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FilmSpec } from '@masia-media-lab/spec';
import { registerSceneRenderer } from '@masia-media-lab/studio-tools';
import { exportSceneRenderer, type RenderProgress } from '../src/render';
import { renderReady, whyNoRender } from '../../export/test/render-env.ts';
import { bench, film, type Bench } from './helpers';

const ready = renderReady(await whyNoRender());

/** The short film with a city engine on s02, parked under the scene's own layers. */
function seeded(): FilmSpec {
  const spec = film();
  spec.scenes[1]!.layers.push({ id: 'world', kind: 'procedural', generator: 'city', params: { seed: 1, flightS: 12 }, startMs: 0, endMs: 1_000, z: 9, opacity: 1, parked: true });
  return spec;
}

let b: Bench;
let undo: (() => void) | undefined;
const heard: RenderProgress[] = [];

beforeAll(async () => {
  if (!ready) return;
  b = await bench(seeded());
  undo = registerSceneRenderer(exportSceneRenderer({ onProgress: (p) => heard.push(p) }));
});

afterAll(async () => {
  undo?.();
  await b?.cleanup();
});

describe.skipIf(!ready)('render a scene from the editor', () => {
  it('renders the engine of one scene through the film export, and parks the video on the scene', async () => {
    const before = await b.version();
    const r = (await b.call('studio_scene_render', { scene: 's02', fromS: 0, toS: 0.2, scale: 0.25 })) as Record<string, unknown>;
    expect(r['success'], String(r['message'])).toBe(true);
    expect(r).toMatchObject({ durationS: 0.2, frames: 6, width: 320, height: 180, layer: 'render-s02', artifact: 'render-s02' });
    // `file` as the film names it, `path` on this machine
    const path = r['file'] as string;
    expect(path).toMatch(/^renders\/s02-engine-[0-9a-f]{8}\.mp4$/);
    expect(r['path']).toBe(join(b.dir, path));
    expect(statSync(join(b.dir, path)).size).toBeGreaterThan(0);
    expect(Number(r['seconds'])).toBeGreaterThan(0);
    // the frame counts came back while it ran, and the copy of the draft it rendered is gone
    expect(heard.at(-1)).toEqual({ scene: 's02', done: 6, total: 6 });
    expect(readdirSync(b.dir).filter((f) => f.startsWith('.studio-render-'))).toEqual([]);

    const spec = await b.spec();
    expect(spec.draft.version).toBe(before + 1);
    const s02 = spec.scenes[1]!;
    expect(s02.layers.at(-1)).toMatchObject({ id: 'render-s02', kind: 'video', src: path, parked: true });
    expect(s02.artifacts?.find((a) => a.id === 'render-s02')).toMatchObject({ kind: 'video', src: path });
    expect(existsSync(join(b.dir, path))).toBe(true);
  }, 180_000);
});
