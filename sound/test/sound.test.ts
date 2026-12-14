import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audioTimeline, FilmSpecSchema, hasErrors, sentenceSet, sentenceSounds, unwrap, validate, type FilmSpec } from '@masia-media-lab/spec';
import loreShort from '@masia-media-lab/spec/examples/lore-short.json';
import { adapterIds, decodeWav, durationMs, encodeWav, filePeaks, layoutSvg, makeSfx, peaksOf, registerAdapter, sha256Of, voiceFilm, voiceOf } from '../src/index.ts';

const film = (): FilmSpec => FilmSpecSchema.parse(structuredClone(loreShort));
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mml-sound-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('wav', () => {
  it('writes 16-bit mono and reads it back to within one step', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25]);
    const wav = encodeWav({ rate: 24_000, samples });
    expect(wav.length).toBe(44 + samples.length * 2);
    const back = decodeWav(wav);
    expect(back.rate).toBe(24_000);
    for (let i = 0; i < samples.length; i += 1) expect(Math.abs(back.samples[i]! - samples[i]!)).toBeLessThan(1 / 16_000);
    expect(durationMs({ rate: 24_000, samples: new Float32Array(24_001) })).toBe(1_001);
  });
});

describe('voice adapters', () => {
  it('ships fake and kokoro, and refuses an unknown one by naming the known', async () => {
    expect(await adapterIds()).toEqual(expect.arrayContaining(['fake', 'kokoro']));
    await expect(voiceOf('nope')).rejects.toThrow(/fake.*kokoro|kokoro.*fake/);
  });

  it('fake: as long as the text would take, the same every time, other words other samples', async () => {
    const v = await voiceOf('fake');
    const a = await v.say('Hello, film.', 'en', 1);
    expect(durationMs(a)).toBe(Math.round('Hello, film.'.length * 62));
    expect(sha256Of(encodeWav(await v.say('Hello, film.', 'en', 1)))).toBe(sha256Of(encodeWav(a)));
    expect(sha256Of(encodeWav(await v.say('Hello, world.', 'en', 1)))).not.toBe(sha256Of(encodeWav(a)));
    expect(sha256Of(encodeWav(await v.say('Hello, film.', 'en', 2)))).not.toBe(sha256Of(encodeWav(a)));
    await expect(v.say('Hi.', 'xx', 1)).rejects.toThrow(/does not speak "xx"/);
  });

  it('kokoro: stock voices only, by name, English only', async () => {
    expect((await voiceOf('kokoro')).info).toMatchObject({ voice: 'af_heart', langs: ['en'], deterministic: true, needs: 'local-model' });
    await expect(voiceOf('kokoro', { voice: '/tmp/someone.npy' })).rejects.toThrow(/stock/);
    await expect(voiceOf('kokoro', { voice: 'ff_siwis' })).rejects.toThrow(/stock English/);
    await expect(voiceOf('kokoro', { speed: 5 })).rejects.toThrow(/speed/);
    await expect((await voiceOf('kokoro')).say('Hi.', 'uk', 1)).rejects.toThrow(/does not speak "uk"/);
  });

  it('kokoro: says a sentence, the same bytes twice (only where the model files are set up)', async (ctx) => {
    if (!process.env['KOKORO_MODEL'] || !process.env['KOKORO_VOICES'] || !existsSync(process.env['KOKORO_MODEL'])) ctx.skip();
    const v = await voiceOf('kokoro');
    const a = await v.say('Hello, film.', 'en', 1);
    expect(a.rate).toBe(24_000);
    expect(durationMs(a)).toBeGreaterThan(500);
    expect(durationMs(a)).toBeLessThan(3_000);
    expect(sha256Of(encodeWav(await v.say('Hello, film.', 'en', 1)))).toBe(sha256Of(encodeWav(a)));
  });

  it('refuses a second adapter under a taken id', () => {
    const bad = { id: 'fake', needsEnv: [], describe: () => ({}) as never, say: async () => ({ rate: 1, samples: new Float32Array(1) }) };
    expect(() => registerAdapter(bad)).toThrow(/registered already/);
  });
});

describe('voiceFilm', () => {
  it('voices every sentence without a take, writes the files and records them as picked takes', async () => {
    const v = await voiceOf('fake');
    const r = await voiceFilm(film(), { lang: 'en', voice: v, filmDir: dir });
    const all = sentenceSounds(r.spec, 'en');
    expect(r.made).toHaveLength(all.length);
    expect(all.every((s) => s.pick === 't1')).toBe(true);
    for (const m of r.made) {
      const bytes = new Uint8Array(await readFile(join(dir, m.src)));
      expect(sha256Of(bytes)).toBe(m.sha256);
      expect(m.src).toMatch(new RegExp(`^media/vo/${m.sentenceId.replace('.', '\\.')}\\.en\\.fake-[0-9a-f]{10}\\.wav$`));
    }
    expect(hasErrors(validate(r.spec))).toBe(false);
    expect(audioTimeline(r.spec, 'en').tracks[0]!.clips).toHaveLength(all.length);
    // a second run has nothing to do
    const again = await voiceFilm(r.spec, { lang: 'en', voice: v, filmDir: dir });
    expect(again.made).toEqual([]);
    expect(again.spec).toBe(r.spec);
  });

  it('says a sentence again once its text changed, and keeps the old take', async () => {
    const v = await voiceOf('fake');
    const first = await voiceFilm(film(), { lang: 'en', voice: v, filmDir: dir, only: ['s01.1'] });
    const changed = unwrap(sentenceSet(first.spec, { sceneId: 's01', sentenceId: 's01.1', text: { en: 'A different line.' } }, { expectedDraftVersion: first.spec.draft.version })).spec;
    expect(sentenceSounds(changed, 'en').find((s) => s.sentenceId === 's01.1')!.state).toBe('stale');
    const r = await voiceFilm(changed, { lang: 'en', voice: v, filmDir: dir, only: ['s01.1'] });
    const voice = r.spec.scenes[0]!.sentences[0]!.voice!['en']!;
    expect(voice.takes.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(voice.pick).toBe('t2');
    expect(sentenceSounds(r.spec, 'en').find((s) => s.sentenceId === 's01.1')!.state).not.toBe('stale');
  });

  it('fit: stretches a window to hold its take as far as the next sentence allows', async () => {
    const v = await voiceOf('fake', { msPerChar: 200 });
    const r = await voiceFilm(film(), { lang: 'en', voice: v, filmDir: dir, only: ['s01.1'], fit: true });
    const m = r.made[0]!;
    const s = r.spec.scenes[0]!.sentences;
    expect(m.fittedEndMs).toBe(s[1]!.startMs);
    expect(s[0]!.endMs).toBe(s[1]!.startMs);
    expect(m.overMs).toBe(s[0]!.startMs + m.durMs - s[1]!.startMs);
  });
});

describe('effects', () => {
  it('makes each kind at its length, peaking where asked, the same bytes for the same seed', () => {
    for (const kind of ['whoosh', 'chime', 'tick'] as const) {
      const a = makeSfx(kind, { durMs: 500, seed: 3 });
      expect(durationMs(a), kind).toBe(500);
      expect(Math.max(...a.samples.map(Math.abs)), kind).toBeCloseTo(0.7, 5);
      expect(sha256Of(encodeWav(makeSfx(kind, { durMs: 500, seed: 3 }))), kind).toBe(sha256Of(encodeWav(a)));
    }
    expect(sha256Of(encodeWav(makeSfx('whoosh', { seed: 1 })))).not.toBe(sha256Of(encodeWav(makeSfx('whoosh', { seed: 2 }))));
  });
});

describe('the command', () => {
  const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli.ts');
  const sound = (args: string[]) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
      const child = execFile(process.execPath, ['--experimental-strip-types', '--no-warnings', CLI, ...args], { env: { ...process.env, INIT_CWD: dir }, timeout: 60_000 }, (_e, stdout, stderr) =>
        done({ code: child.exitCode, stdout, stderr }),
      );
    });

  it('sfx, peaks and layout make the folder their --out names when it is not there yet', async () => {
    const sfx = await sound(['sfx', 'whoosh', '--out', 'media/sfx/whoosh.wav', '--dur', '300', '--seed', '2']);
    expect(sfx.stderr).toBe('');
    expect(sfx.code).toBe(0);
    const wav = await readFile(join(dir, 'media', 'sfx', 'whoosh.wav'));
    expect(sha256Of(wav)).toBe(sha256Of(encodeWav(makeSfx('whoosh', { durMs: 300, seed: 2 }))));
    const peaks = await sound(['peaks', 'media/sfx/whoosh.wav', '--cache', 'cache', '--out', 'media/peaks/whoosh.json']);
    expect(peaks.code, peaks.stderr).toBe(0);
    expect(JSON.parse(await readFile(join(dir, 'media', 'peaks', 'whoosh.json'), 'utf8'))).toMatchObject({ durMs: 300 });
    const filmFile = join(dir, 'film.json');
    await writeFile(filmFile, JSON.stringify(film()));
    const layout = await sound(['layout', 'film.json', '--out', 'out/pictures/layout.svg']);
    expect(layout.code, layout.stderr).toBe(0);
    expect(existsSync(join(dir, 'out', 'pictures', 'layout.svg'))).toBe(true);
  }, 90_000);
});

describe('peaks', () => {
  it('measures min and max per slice', () => {
    const samples = new Float32Array(2_000);
    samples[10] = 0.5;
    samples[1_500] = -1;
    const p = peaksOf({ rate: 1_000, samples }, 'x', 10);
    expect(p.min).toHaveLength(20);
    expect(p.max[0]).toBe(64);
    expect(p.min[15]).toBe(-127);
    expect(p.durMs).toBe(2_000);
  });

  it('keeps them by the file\'s sha256 and reads them from there the second time', async () => {
    const file = join(dir, 'chime.wav');
    await writeFile(file, encodeWav(makeSfx('chime', { durMs: 300 })));
    const cacheDir = join(dir, 'cache');
    const a = await filePeaks(file, { cacheDir });
    expect(a.cached).toBe(false);
    expect(a.peaks.min).toHaveLength(30);
    const b = await filePeaks(file, { cacheDir });
    expect(b).toMatchObject({ cached: true, path: a.path });
    expect(b.peaks).toEqual(a.peaks);
    expect(JSON.stringify(a.peaks).length).toBeLessThan(1_000);
  });
});

describe('layout', () => {
  it('draws the four lanes and every clip, the same bytes for the same timeline', async () => {
    const v = await voiceOf('fake');
    const spec = (await voiceFilm(film(), { lang: 'en', voice: v, filmDir: dir })).spec;
    const svg = layoutSvg(audioTimeline(spec, 'en'));
    for (const lane of ['voice', 'sfx', 'footage', 'bed']) expect(svg).toContain(`>${lane}</text>`);
    expect(svg).toContain('s01.1 t1');
    expect(layoutSvg(audioTimeline(spec, 'en'))).toBe(svg);
  });
});
