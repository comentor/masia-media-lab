import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import type { FilmSpec } from '@masia-media-lab/spec';
import { openCapture } from '../src/browser.ts';
import { renderFilm, renderStill } from '../src/render.ts';
import { renderReady, whyNoRender } from './render-env.ts';

/**
 * A city layer in a real browser: the player draws it through the lazy chunk of the city's own stage code, in the browser
 * flags the export renders with (no GPU: three.js falls back to software GL). Same rule as determinism.test.ts: skips on a
 * machine with no Chromium or ffmpeg, fails instead when MML_REQUIRE_RENDER is set.
 */
const ready = renderReady(await whyNoRender());
const exec = promisify(execFile);
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const example = resolve(import.meta.dirname, '../../examples/city-flight/city-flight.json');
const work = mkdtempSync(join(tmpdir(), 'mml-city-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

type Scene = FilmSpec['scenes'][number];
const exampleSpec = JSON.parse(readFileSync(example, 'utf8')) as FilmSpec;
const world = (scene: Scene): Scene['layers'][number] => scene.layers.find((l) => l.id === 'world')!;

/** A film file in the temp folder: the example's flight, without its captions, with `seed` on every world layer. */
function film(name: string, shape: 'split' | 'whole', seed = 1): string {
  const copy = structuredClone(exampleSpec);
  const bare = copy.scenes.map((s): Scene => ({ ...s, layers: [{ ...world(s), params: { ...world(s).params, seed } }] }));
  if (shape === 'whole') {
    const [first] = bare as [Scene];
    first.durMs = 12_000;
    world(first).endMs = 12_000;
    first.camera = { keys: [{ tMs: 0, x: 0, y: 0, zoom: 1 }, { tMs: 12_000, x: 0, y: 0, zoom: 1 }] };
    copy.scenes = [first];
  } else {
    copy.scenes = bare;
  }
  const file = join(work, `${name}.json`);
  writeFileSync(file, JSON.stringify(copy));
  return file;
}

/** A film of one 2 s scene per seed, each with a world layer of its own flight. */
function seeds(name: string, list: readonly number[]): string {
  const copy = structuredClone(exampleSpec);
  const [first] = copy.scenes as [Scene];
  copy.scenes = list.map((seed, i): Scene => ({
    ...structuredClone(first),
    id: `s${String(i + 1).padStart(2, '0')}`,
    durMs: 2000,
    sentences: [],
    layers: [{ ...world(first), endMs: 2000, params: { seed } }],
    camera: { keys: [{ tMs: 0, x: 0, y: 0, zoom: 1 }, { tMs: 2000, x: 0, y: 0, zoom: 1 }] },
    transitionIn: { kind: 'cut', ms: 0 },
  }));
  const file = join(work, `${name}.json`);
  writeFileSync(file, JSON.stringify(copy));
  return file;
}

describe.skipIf(!ready)('a city layer, end to end', () => {
  const probes = [0, 2500, 4900, 5100, 8000, 11_900];

  it('loads with its world prepared, and draws a city rather than the placeholder', async () => {
    const s = await openCapture({ specFile: example });
    expect(s.info.missing).toEqual([]);
    expect(s.info.cityWorld).toBeNull();
    expect(s.info).toMatchObject({ width: 1280, height: 720, fps: 30, totalMs: 12_000 });
    const raw = await s.frame(2500, 'raw');
    await s.close();
    const px = new Uint32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    expect(px.length).toBe(1280 * 720);
    // a placeholder is a flat plate with a line of text; a city is shaded spheres, sky and fog
    expect(new Set(px).size).toBeGreaterThan(5000);
  });

  it('a browser with no WebGL cannot make the world: the load says so, and a render or a still stops without writing a file', async () => {
    // --disable-3d-apis is a Chromium switch that leaves no WebGL context, which is what a machine without software GL looks like.
    const noGl = ['--disable-3d-apis'];
    const s = await openCapture({ specFile: example, args: noGl });
    try {
      expect(s.info.cityWorld).toMatch(/^the 3D world of a city layer \(.+\)$/);
    } finally {
      await s.close();
    }
    const mp4 = join(work, 'no-webgl.mp4');
    const png = join(work, 'no-webgl.png');
    await expect(renderFilm({ specFile: example, out: mp4, args: noGl, toS: 1 })).rejects.toThrow(/3D world could not be made here/);
    await expect(renderStill({ specFile: example, out: png, atS: 1, args: noGl })).rejects.toThrow(/3D world could not be made here/);
    expect(existsSync(mp4)).toBe(false);
    expect(existsSync(png)).toBe(false);
  });

  it('the same t gives the same frame hash, in one browser (asked in reverse) and in a fresh one', async () => {
    const one = await openCapture({ specFile: example });
    const first = [];
    for (const t of probes) first.push(await one.hash(t));
    const again = [];
    for (const t of [...probes].reverse()) again.push(await one.hash(t));
    await one.close();
    expect(again.reverse()).toEqual(first);

    const two = await openCapture({ specFile: example });
    const fresh = [];
    for (const t of probes) fresh.push(await two.hash(t));
    await two.close();
    expect(fresh).toEqual(first);
  });

  it('different instants of the flight are different frames', async () => {
    const s = await openCapture({ specFile: example });
    const hashes = new Set<string>();
    for (const t of probes) hashes.add(await s.hash(t));
    await s.close();
    expect(hashes.size).toBe(probes.length);
  });

  it('a flight cut in two scenes shows the same frames as the flight in one: the cut hides nothing', async () => {
    const split = await openCapture({ specFile: film('split', 'split') });
    const whole = await openCapture({ specFile: film('whole', 'whole') });
    const at = [0, 2500, 4900, 5000, 7000, 11_900];
    try {
      for (const t of at) expect(await split.hash(t), `t = ${t} ms`).toBe(await whole.hash(t));
    } finally {
      await split.close();
      await whole.close();
    }
  });

  it('the seed of the layer reaches the picture: another seed is another city at the same instant', async () => {
    const one = await openCapture({ specFile: film('seed-1', 'whole', 1) });
    const two = await openCapture({ specFile: film('seed-2', 'whole', 2) });
    try {
      expect(await two.hash(6000)).not.toBe(await one.hash(6000));
    } finally {
      await one.close();
      await two.close();
    }
  });

  it('a film with more flights than the world keeps stages for draws the same frames: an evicted stage is uploaded again', async () => {
    // Four distinct seeds are four stages, all built while the film loads. The world keeps three, so the first stage is disposed
    // before any frame of the film is drawn, and its shot still draws it: that frame must be the one a film of that seed alone draws.
    const many = await openCapture({ specFile: seeds('four-seeds', [1, 2, 3, 4]) });
    const alone = await openCapture({ specFile: seeds('seed-1-alone', [1]) });
    const last = await openCapture({ specFile: seeds('seed-4-alone', [4]) });
    try {
      expect(many.info.missing).toEqual([]);
      expect(await many.hash(1000), 'the evicted first stage').toBe(await alone.hash(1000));
      expect(await many.hash(7000), 'the newest stage').toBe(await last.hash(1000));
    } finally {
      await many.close();
      await alone.close();
      await last.close();
    }
  });

  it("a film frame is the city's own bake frame: the same PNG bytes, on this machine", async () => {
    // One scene, the layer with every default, a still camera: the film then asks for the same 30 fps frames the bake draws.
    // A bare layer flies the miniature (the layer's own defaults are its four rungs and 6 s), so the bake is asked for it by name.
    const copy = structuredClone(exampleSpec);
    const [first] = copy.scenes as [Scene];
    first.durMs = 6000;
    first.layers = [{ ...world(first), endMs: 6000, params: {} }];
    first.camera = { keys: [{ tMs: 0, x: 0, y: 0, zoom: 1 }, { tMs: 6000, x: 0, y: 0, zoom: 1 }] };
    copy.scenes = [first];
    const file = join(work, 'mini.json');
    writeFileSync(file, JSON.stringify(copy));

    const frames = [0, 90, 150];
    const bake = join(work, 'bake');
    await exec(process.execPath, [resolve(import.meta.dirname, '../../city/src/render.mjs'), '--flight', 'mini', '--only', frames.join(','), '--out', bake]);
    const s = await openCapture({ specFile: file });
    try {
      for (const i of frames) {
        const fromFilm = await s.frame((i * 1000) / 30, 'png');
        const fromBake = readFileSync(join(bake, 'frames', `f${String(i).padStart(4, '0')}.png`));
        expect(sha(fromFilm), `frame ${i}`).toBe(sha(fromBake));
      }
    } finally {
      await s.close();
    }
  });
});
