import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { afterAll, describe, expect, it } from 'vitest';
import { sceneSpans, totalDurationMs } from '@masia-media-lab/spec';
import { CHROMIUM_ARGS, openCapture } from '../src/browser.ts';
import { ffmpegAvailable, run } from '../src/ffmpeg.ts';
import { captureFrames, frameRange, loadSpecFile, renderFilm } from '../src/render.ts';

/**
 * The end-to-end half of the determinism claim: real pixels from a real browser. Needs ffmpeg and a Chromium on the
 * machine (no keys, no GPU, no network); when either is missing the file skips instead of failing.
 */
async function canRender(): Promise<boolean> {
  if (!(await ffmpegAvailable())) return false;
  try {
    const b = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
    await b.close();
    return true;
  } catch {
    return false;
  }
}

const ready = await canRender();
const lore = resolve(import.meta.dirname, '../../spec/examples/lore-short.json');
const work = mkdtempSync(join(tmpdir(), 'mml-export-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe.skipIf(!ready)('determinism, end to end', () => {
  const { spec } = loadSpecFile(lore);
  const spans = sceneSpans(spec);
  // a plain frame, a frame inside a transition, a frame late in the film
  const probes = [0, 1500, spans[1]!.startMs + 200, spans[2]!.startMs + 1000, spans[3]!.startMs + 2500];

  it('the same t rendered twice gives the same frame hash, in one browser and in a fresh one', async () => {
    const one = await openCapture({ specFile: lore });
    const first = [];
    for (const t of probes) first.push(await one.hash(t));
    const again = [];
    for (const t of [...probes].reverse()) again.push(await one.hash(t));
    await one.close();
    expect(again.reverse()).toEqual(first);

    const two = await openCapture({ specFile: lore });
    const fresh = [];
    for (const t of probes) fresh.push(await two.hash(t));
    await two.close();
    expect(fresh).toEqual(first);
  });

  it('different instants give different frames (the hash is not constant)', async () => {
    const s = await openCapture({ specFile: lore });
    const hashes = new Set<string>();
    for (const t of probes) hashes.add(await s.hash(t));
    await s.close();
    expect(hashes.size).toBe(probes.length);
  });

  it('a 2 s excerpt rendered twice gives identical raw frame bytes', async () => {
    const fps = 30;
    const r = frameRange(totalDurationMs(spec), fps, 1, 3);
    const run = async (): Promise<{ digest: string; frames: number; bytes: number }> => {
      const s = await openCapture({ specFile: lore });
      const digest = createHash('sha256');
      let frames = 0;
      let bytes = 0;
      for await (const f of captureFrames(s, fps, r.first, r.count, 'raw')) {
        digest.update(f.data);
        frames += 1;
        bytes += f.data.length;
      }
      await s.close();
      return { digest: digest.digest('hex'), frames, bytes };
    };
    const a = await run();
    const b = await run();
    expect(a.frames).toBe(60);
    expect(a.bytes).toBe(60 * 1280 * 720 * 4);
    expect(b).toEqual(a);
  });

  it('renders an excerpt to an mp4 of the right size and length, with a cue sidecar beside it', async () => {
    const out = join(work, 'excerpt.mp4');
    const r = await renderFilm({ specFile: lore, out, fromS: 1, toS: 2, captions: 'sentence' });
    expect(existsSync(out)).toBe(true);
    expect(r.probe).toMatchObject({ codec: 'h264', width: 1280, height: 720, frames: 30, pixFmt: 'yuv420p' });
    expect(r.probe.fps).toBe(30);
    const cues = JSON.parse(readFileSync(r.cuesFile, 'utf8')) as { durationMs: number; timing: string };
    expect(cues.timing).toBe('estimated');
    expect(cues.durationMs).toBe(1000);
  });

  it('mixes the spec bed into the master as an audio stream as long as the video', async () => {
    const wav = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', join(work, 'bed.wav')]);
    expect(wav.code, wav.stderr).toBe(0);
    const withBed = { ...JSON.parse(readFileSync(lore, 'utf8')), bed: { src: 'bed.wav', gainDb: -6, fadeInMs: 300, fadeOutMs: 300 } };
    const file = join(work, 'with-bed.json');
    writeFileSync(file, JSON.stringify(withBed));
    const r = await renderFilm({ specFile: file, out: join(work, 'with-bed.mp4'), fromS: 1, toS: 2 });
    expect(r.warnings).toEqual([]);
    expect(r.probe.hasAudio).toBe(true);
    expect(r.probe.frames).toBe(30);
    expect(r.probe.durationS).toBeGreaterThan(0.95);
    expect(r.probe.durationS).toBeLessThan(1.1);
  });
});
