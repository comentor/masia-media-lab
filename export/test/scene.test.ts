import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import type { FilmSpec } from '@masia-media-lab/spec';
import { run } from '../src/ffmpeg.ts';
import { sceneBounds, sceneSpec } from '../src/scene.ts';
import { renderReady, whyNoRender } from './render-env.ts';

/**
 * One scene on its own (`film render --scene`, `--layers engine`): which seconds a scene plays, the spec an engine render plays,
 * and a short render through the CLI. The render skips on a machine without Chromium or ffmpeg and fails there instead when
 * MML_REQUIRE_RENDER is set (render-env.ts).
 */
const ready = renderReady(await whyNoRender());
const exec = promisify(execFile);
const work = mkdtempSync(join(tmpdir(), 'mml-scene-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const PKG = resolve(import.meta.dirname, '..');
/** The CLI as a person runs it (`film ...`): node with tsx, from the package folder (where `--import tsx` resolves). */
const film = (args: string[]) => exec(process.execPath, ['--import', 'tsx', join(PKG, 'src', 'cli.ts'), ...args], { cwd: PKG });

type Scene = FilmSpec['scenes'][number];
const cameraOf = (ms: number): Scene['camera'] => ({ keys: [{ tMs: 0, x: 0, y: 0, zoom: 1 }, { tMs: ms, x: 0, y: 0, zoom: 1 }] });

/**
 * Three one-second scenes: red; blue over a parked city engine, crossfading in from the red; a parked green one. In the film s02
 * is blue (half red at its start); its engine render is the city, from its first frame.
 */
function threeScenes(): FilmSpec {
  const scene = (id: string, layers: Scene['layers'], extra: Partial<Scene> = {}): Scene => ({
    id, title: id, durMs: 1000, pauseMs: 0, parked: false, sentences: [], layers, camera: cameraOf(1000), transitionIn: { kind: 'cut', ms: 0 }, shelf: [], ...extra,
  });
  const solid = (id: string, color: string): Scene['layers'][number] => ({ id, kind: 'procedural', generator: 'solid', params: { color }, startMs: 0, endMs: 1000, z: 0, opacity: 1 });
  return {
    version: 1, title: 'Three scenes', fps: 30, size: { w: 1280, h: 720 }, languages: ['en'], draft: { version: 0 },
    scenes: [
      scene('s01', [solid('red', '#ff0000')]),
      scene('s02', [solid('blue', '#0000ff'), { id: 'world', kind: 'procedural', generator: 'city', params: { seed: 1, flightS: 12 }, startMs: 0, endMs: 1000, z: 1, opacity: 1, parked: true }], { transitionIn: { kind: 'crossfade', ms: 500 } }),
      scene('s03', [solid('green', '#00ff00')], { parked: true }),
    ],
  } as FilmSpec;
}

describe('a scene on its own', () => {
  it('plays the seconds the scene has on the film\'s timeline; a parked or missing scene is said so', () => {
    const spec = threeScenes();
    expect(sceneBounds(spec, 's01')).toEqual({ fromS: 0, toS: 1 });
    expect(sceneBounds(spec, 's02')).toEqual({ fromS: 1, toS: 2 });
    expect(() => sceneBounds(spec, 's03')).toThrow(/s03 is parked/);
    expect(() => sceneBounds(spec, 's09')).toThrow(/no scene "s09" \(scenes: s01, s02, s03\)/);
  });

  it('renders the engine alone: its layers on, the others parked, a cut in; the rest of the film as it was', () => {
    const spec = threeScenes();
    const before = structuredClone(spec);
    const out = sceneSpec(spec, 's02', 'engine');
    expect(spec).toEqual(before);
    const s02 = out.scenes[1]!;
    expect(s02.transitionIn).toEqual({ kind: 'cut', ms: 0 });
    expect(s02.layers.map((l) => [l.id, l.parked ?? false])).toEqual([['blue', true], ['world', false]]);
    expect(out.scenes[0]).toEqual(spec.scenes[0]);
    expect(out.scenes[2]).toEqual(spec.scenes[2]);
    expect(sceneSpec(spec, 's02', 'film')).toBe(spec);
    expect(() => sceneSpec(spec, 's01', 'engine')).toThrow(/s01 has no engine layer/);
    expect(() => sceneSpec(spec, 's09', 'engine')).toThrow(/no scene "s09"/);
  });

  it.skipIf(!ready)('renders a short stretch of the engine through the CLI: the city from the first frame, not the scene before', async () => {
    const file = join(work, 'three.json');
    writeFileSync(file, JSON.stringify(threeScenes()));
    const out = join(work, 's02-engine.mp4');
    const r = await film(['render', file, '--scene', 's02', '--layers', 'engine', '--from', '0', '--to', '0.2', '--scale', '0.25', '--no-audio', '--out', out]);
    expect(r.stdout).toMatch(/320x180/);
    // the copy of the spec it rendered is gone
    expect(readFileSync(file, 'utf8')).toBe(JSON.stringify(threeScenes()));
    const probe = await run('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,width,height', '-of', 'json', out]);
    const stream = (JSON.parse(probe.stdout) as { streams: { nb_read_frames: string; width: number; height: number }[] }).streams[0]!;
    expect(stream).toMatchObject({ width: 320, height: 180, nb_read_frames: '6' });
    // the first frame: the city (many colours), and none of the red scene before it or the blue layer parked over it
    const raw = await rawFrame(out);
    const colours = new Set<number>();
    let red = 0;
    let blue = 0;
    for (let i = 0; i < raw.length; i += 3) {
      colours.add((raw[i]! << 16) | (raw[i + 1]! << 8) | raw[i + 2]!);
      if (raw[i]! > 200 && raw[i + 1]! < 40 && raw[i + 2]! < 40) red++;
      if (raw[i + 2]! > 200 && raw[i]! < 40 && raw[i + 1]! < 40) blue++;
    }
    expect(colours.size).toBeGreaterThan(500);
    expect(red).toBe(0);
    expect(blue).toBe(0);
  }, 180_000);

  it('refuses --layers without --scene', async () => {
    const file = join(work, 'alone.json');
    writeFileSync(file, JSON.stringify(threeScenes()));
    const err = await film(['render', file, '--layers', 'engine', '--out', join(work, 'x.mp4')]).then(() => null, (e: { stderr: string }) => e.stderr);
    expect(err).toMatch(/--layers needs --scene/);
  });
});

/** The first frame of a video as RGB bytes. */
async function rawFrame(file: string): Promise<Buffer> {
  const r = await promisify(execFile)('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer', maxBuffer: 64 << 20 });
  return r.stdout;
}
