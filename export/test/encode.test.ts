import { describe, expect, it } from 'vitest';
import { bedFilter, COLOR_FILTER, masterArgs } from '../src/encode.ts';

const base = { width: 1280, height: 720, fps: 30, output: 'o.mp4', crf: 16, durationS: 2 };

describe('master arguments', () => {
  it('reads raw RGBA frames of the stated size from stdin', () => {
    const a = masterArgs({ ...base, format: 'raw' });
    expect(a.slice(a.indexOf('-f'), a.indexOf('-f') + 2)).toEqual(['-f', 'rawvideo']);
    expect(a[a.indexOf('-s') + 1]).toBe('1280x720');
    expect(a[a.indexOf('-pix_fmt') + 1]).toBe('rgba');
    expect(a).toContain('pipe:0');
  });

  it('reads a PNG sequence from stdin in png mode', () => {
    const a = masterArgs({ ...base, format: 'png' });
    expect(a).toContain('image2pipe');
    expect(a).not.toContain('rawvideo');
  });

  it('states the colour conversion and tags the file Rec. 709', () => {
    const a = masterArgs({ ...base, format: 'raw' });
    expect(a[a.indexOf('-vf') + 1]).toBe(COLOR_FILTER);
    expect(COLOR_FILTER).toContain('out_color_matrix=bt709');
    for (const k of ['-colorspace', '-color_primaries', '-color_trc']) expect(a[a.indexOf(k) + 1]).toBe('bt709');
  });

  it('keeps the excerpt length and a 2 s GOP', () => {
    const a = masterArgs({ ...base, format: 'raw', durationS: 2.5 });
    expect(a[a.indexOf('-t') + 1]).toBe('2.500');
    expect(a[a.indexOf('-g') + 1]).toBe('60');
  });

  it('names the container, so the output file may carry any extension (a render writes to `<out>.part` first)', () => {
    const a = masterArgs({ ...base, format: 'raw', output: 'master.mp4.part' });
    expect(a.slice(-3)).toEqual(['-f', 'mp4', 'master.mp4.part']);
  });

  it('puts the video filter inside the graph when audio is mixed in', () => {
    const a = masterArgs({ ...base, format: 'raw', audio: { file: 'bed.wav', filter: 'volume=-6dB' } });
    expect(a).not.toContain('-vf');
    expect(a[a.indexOf('-filter_complex') + 1]).toBe(`[0:v]${COLOR_FILTER}[v];[1:a]volume=-6dB[a]`);
    expect(a).toContain('bed.wav');
  });
});

describe('bed filter', () => {
  it('applies gain and both fades on the film timeline before cutting the excerpt', () => {
    const f = bedFilter({ gainDb: -9, fadeInMs: 2000, fadeOutMs: 3000 }, 10_000, 20_000, 30_000);
    expect(f).toBe('volume=-9dB,afade=t=in:st=0:d=2.000,afade=t=out:st=27.000:d=3.000,atrim=start=10.000:end=20.000,asetpts=PTS-STARTPTS,apad');
  });
  it('leaves out a fade of zero length', () => {
    const f = bedFilter({ gainDb: 0, fadeInMs: 0, fadeOutMs: 0 }, 0, 5000, 5000);
    expect(f).not.toContain('afade');
  });
});
