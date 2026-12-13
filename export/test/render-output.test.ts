import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderFilm, renderStill, requireWorld } from '../src/render.ts';

/**
 * renderFilm with the browser, ffmpeg and ffprobe replaced by doubles, so the way it treats the output file can be
 * tested without any of them. The "encoder" appends every frame to the file it was told to write.
 */
const fake = vi.hoisted(() => ({
  /** The frame (0-based) whose capture throws, or -1. */
  failCaptureAt: -1,
  failEnd: false,
  failStart: false,
  /** What the page says about the files that did not load, and about the 3D world of a city layer. */
  missing: [] as string[],
  cityWorld: null as string | null,
  outputs: [] as string[],
  killed: 0,
  closed: 0,
  /** Whether the file ffprobe was asked about existed at that moment. */
  probed: [] as Array<{ file: string; existed: boolean }>,
}));

vi.mock('../src/browser.ts', async () => {
  const fs = await import('node:fs');
  void fs;
  return {
    openCapture: async () => {
      let n = 0;
      return {
        info: { width: 64, height: 36, missing: fake.missing, cityWorld: fake.cityWorld },
        frame: async () => {
          if (n === fake.failCaptureAt) throw new Error('the page crashed');
          n += 1;
          return Buffer.from(`frame${n};`);
        },
        hash: async () => '',
        close: async () => {
          fake.closed += 1;
        },
      };
    },
  };
});

vi.mock('../src/ffmpeg.ts', async () => {
  const fs = await import('node:fs');
  return {
    run: async () => ({ code: 1, stdout: '', stderr: '' }),
    startFrameSink: (args: string[]) => {
      if (fake.failStart) throw new Error('cannot start ffmpeg: ENOENT');
      const output = args[args.length - 1] as string;
      fake.outputs.push(output);
      fs.writeFileSync(output, '');
      return {
        write: async (frame: Buffer) => {
          fs.appendFileSync(output, frame);
        },
        end: async () => {
          if (fake.failEnd) throw new Error('ffmpeg exited 1: out of disk');
        },
        kill: () => {
          fake.killed += 1;
        },
      };
    },
  };
});

vi.mock('../src/probe.ts', async () => {
  const fs = await import('node:fs');
  return {
    probe: async (file: string) => {
      fake.probed.push({ file, existed: fs.existsSync(file) });
      return { codec: 'h264', width: 64, height: 36, fps: 30, frames: 3, durationS: 0.1, pixFmt: 'yuv420p', colorSpace: 'bt709', hasAudio: false, bytes: 0, kbps: 0 };
    },
  };
});

const spec = resolve(import.meta.dirname, '../../examples/hello-film/hello-film.json');
let dir: string;
let out: string;

beforeEach(() => {
  fake.failCaptureAt = -1;
  fake.failEnd = false;
  fake.failStart = false;
  fake.missing = [];
  fake.cityWorld = null;
  fake.outputs = [];
  fake.killed = 0;
  fake.closed = 0;
  fake.probed = [];
  dir = mkdtempSync(join(tmpdir(), 'mml-render-'));
  out = join(dir, 'master.mp4');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const render = () => renderFilm({ specFile: spec, out, toS: 0.1, audio: false });

describe('the master file', () => {
  it('is written under another name and takes its own only when ffmpeg is done', async () => {
    const r = await render();
    expect(fake.outputs).toHaveLength(1);
    expect(fake.outputs[0]).not.toBe(out);
    expect(fake.outputs[0]!.startsWith(out)).toBe(true);
    expect(readFileSync(out, 'utf8')).toBe('frame1;frame2;frame3;');
    expect(existsSync(fake.outputs[0]!)).toBe(false);
    expect(fake.probed).toEqual([{ file: out, existed: true }]);
    expect(r.out).toBe(out);
    expect(fake.closed).toBe(1);
  });

  it('is not touched when the render fails halfway: the earlier master stays, and no half file is left', async () => {
    writeFileSync(out, 'the master from last night');
    fake.failCaptureAt = 2;
    await expect(render()).rejects.toThrow('the page crashed');
    expect(readFileSync(out, 'utf8')).toBe('the master from last night');
    expect(existsSync(fake.outputs[0]!)).toBe(false);
    expect(fake.killed).toBe(1);
    expect(fake.closed).toBe(1);
  });

  it('is not touched when ffmpeg fails at the end', async () => {
    writeFileSync(out, 'the master from last night');
    fake.failEnd = true;
    await expect(render()).rejects.toThrow('out of disk');
    expect(readFileSync(out, 'utf8')).toBe('the master from last night');
    expect(existsSync(fake.outputs[0]!)).toBe(false);
  });

  it('does not appear at all when the very first render fails', async () => {
    fake.failCaptureAt = 0;
    await expect(render()).rejects.toThrow('the page crashed');
    expect(existsSync(out)).toBe(false);
    expect(existsSync(fake.outputs[0]!)).toBe(false);
  });

  it('does not leave the browser open when ffmpeg cannot be started', async () => {
    fake.failStart = true;
    await expect(render()).rejects.toThrow('cannot start ffmpeg');
    expect(fake.closed).toBe(1);
  });

  it('replaces an earlier master on success', async () => {
    writeFileSync(out, 'the master from last night');
    appendFileSync(out, ' and more');
    await render();
    expect(readFileSync(out, 'utf8')).toBe('frame1;frame2;frame3;');
  });
});

describe('a city layer whose 3D world could not be made', () => {
  const why = 'the 3D world of a city layer (Error creating WebGL context.)';

  it('fails the render, says what is wrong, and writes no master and no frame', async () => {
    fake.missing = [why];
    fake.cityWorld = why;
    await expect(render()).rejects.toThrow(/city layer, but its 3D world could not be made here: the 3D world of a city layer \(Error creating WebGL context\.\)/);
    expect(existsSync(out)).toBe(false);
    expect(fake.outputs).toEqual([]);
    expect(fake.closed).toBe(1);
  });

  it('leaves an earlier master as it was', async () => {
    writeFileSync(out, 'the master from last night');
    fake.cityWorld = why;
    await expect(render()).rejects.toThrow('3D world could not be made');
    expect(readFileSync(out, 'utf8')).toBe('the master from last night');
  });

  it('fails a still the same way, and closes the browser', async () => {
    fake.cityWorld = why;
    const still = join(dir, 'still.png');
    await expect(renderStill({ specFile: spec, atS: 0, out: still })).rejects.toThrow('3D world could not be made');
    expect(existsSync(still)).toBe(false);
    expect(fake.closed).toBe(1);
  });

  it('is not what a missing picture does: that is still a warning, and the render goes on', async () => {
    fake.missing = ['media/scene-01.jpg'];
    const r = await render();
    expect(r.warnings).toContain('missing media drawn as placeholders: media/scene-01.jpg');
    expect(readFileSync(out, 'utf8')).toBe('frame1;frame2;frame3;');
  });

  it('is judged by one rule, for the render, the still and the hash command', () => {
    expect(() => requireWorld({ cityWorld: null })).not.toThrow();
    expect(() => requireWorld({ cityWorld: why })).toThrow('placeholder card');
  });
});
