import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { afterAll, describe, expect, it } from 'vitest';
import { frameAtMs } from '@mml/player/engine';
import { CHROMIUM_ARGS, openCapture } from '../src/browser.ts';
import { ffmpegAvailable, run } from '../src/ffmpeg.ts';

/**
 * Frame-accurate video, end to end. A generated clip carries its own frame number as six black or white cells (bit b
 * of the frame index is cell b), so the drawn frame can be read back from the centre of each cell whatever the codec
 * and the colour conversion do to the exact grey levels. The test asks for film frames and decodes the index from
 * the pixels. VP9 is used because the bundled Chromium decodes it without a proprietary-codec build (an H.264 source
 * needs a system Chrome, see the README).
 */
const CLIP_FPS = 24;
const CLIP_FRAMES = 48;
const CELLS = 6;

/** The clip frame a frame buffer shows: bit b is set when cell b is bright. */
function decodeIndex(px: Uint8Array, width: number, height: number): number {
  let index = 0;
  for (let b = 0; b < CELLS; b += 1) {
    const x = Math.floor(((b + 0.5) * width) / CELLS);
    const y = height >> 1;
    if (px[(y * width + x) * 4]! > 128) index |= 1 << b;
  }
  return index;
}

async function ready(): Promise<boolean> {
  if (!(await ffmpegAvailable())) return false;
  const enc = await run('ffmpeg', ['-hide_banner', '-encoders']);
  if (!enc.stdout.includes('libvpx-vp9')) return false;
  try {
    const b = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
    await b.close();
    return true;
  } catch {
    return false;
  }
}

const can = await ready();
const dir = mkdtempSync(join(tmpdir(), 'mml-video-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function filmWith(video: { rate: number; inMs?: number }, durMs: number): string {
  const spec = {
    version: 1,
    title: 'clip accuracy',
    fps: 30,
    size: { w: 640, h: 360 },
    languages: ['en'],
    draft: { version: 0 },
    scenes: [
      {
        id: 's1',
        title: 'clip',
        durMs,
        pauseMs: 0,
        parked: false,
        sentences: [],
        layers: [{ id: 'clip', kind: 'video', src: 'clip.mp4', startMs: 0, endMs: durMs, z: 0, opacity: 1, fit: 'cover', video }],
        camera: { keys: [{ tMs: 0, x: 0, y: 0, zoom: 1 }] },
        transitionIn: { kind: 'cut', ms: 0 },
        shelf: [],
      },
    ],
  };
  const file = join(dir, `film-${video.rate}-${video.inMs ?? 0}.json`);
  writeFileSync(file, JSON.stringify(spec));
  return file;
}

describe.skipIf(!can)('video layers draw the exact clip frame', () => {
  it('makes the clip and plays it at x1, x0.5 and from an offset', async () => {
    const made = await run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', `color=c=black:s=192x108:r=${CLIP_FPS}:d=${CLIP_FRAMES / CLIP_FPS}`,
      '-vf', "format=gray,geq=lum='if(mod(floor(N/pow(2,floor(X*6/W))),2),235,16)',format=yuv420p",
      '-c:v', 'libvpx-vp9', '-crf', '10', '-b:v', '0', '-g', '12', join(dir, 'clip.mp4'),
    ]);
    expect(made.code, made.stderr).toBe(0);

    const cases = [
      { video: { rate: 1 }, durMs: 2000, clipMs: (t: number) => t },
      { video: { rate: 0.5, inMs: 400 }, durMs: 1200, clipMs: (t: number) => 400 + t * 0.5 },
    ];
    for (const c of cases) {
      const file = filmWith(c.video, c.durMs);
      const s = await openCapture({ specFile: file });
      expect(s.info.missing, 'the clip must open (no decoder, no clip)').toEqual([]);
      const { width, height } = s.info;
      const frames = Math.floor((c.durMs * 30) / 1000);
      const wrong: string[] = [];
      for (let k = 0; k < frames; k += 1) {
        const t = frameAtMs(k, 30);
        const px = await s.frame(t, 'raw');
        const got = decodeIndex(px, width, height);
        const want = Math.min(CLIP_FRAMES - 1, Math.floor((c.clipMs(t) * CLIP_FPS) / 1000 + 1e-6));
        if (got !== want) wrong.push(`t=${t} ms: drew clip frame ${got}, expected ${want}`);
      }
      await s.close();
      expect(wrong, JSON.stringify(c.video)).toEqual([]);
    }
  });
});
