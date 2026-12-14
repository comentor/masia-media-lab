import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bedSet, FilmSpecSchema, sentenceSet, unwrap, voiceTakeAdd, type FilmSpec } from '@masia-media-lab/spec';
import { run } from '../src/cli.ts';
import { gateVoiceFit, gateVoiceMissing, gateVoiceOverBed, gateVoiceOverlap, gateVoiceStale, voiceLines } from '../src/gates/voice.ts';
import { checkSound } from '../src/sound-check.ts';
import { DEFAULTS } from '../src/thresholds.ts';

const v = (s: FilmSpec) => ({ expectedDraftVersion: s.draft.version });
const loreShort: unknown = JSON.parse(readFileSync(new URL('../../spec/examples/lore-short.json', import.meta.url), 'utf8'));
const lore = (): FilmSpec => FilmSpecSchema.parse(structuredClone(loreShort));

/** A take for one sentence of lore-short (the files need not exist for the gates that read the spec). */
function take(s: FilmSpec, sceneId: string, sentenceId: string, durMs: number, src = `vo/${sentenceId}.wav`): FilmSpec {
  return unwrap(voiceTakeAdd(s, { sceneId, sentenceId, lang: 'en', take: { src, durMs, made: { adapter: 'fake' } } }, v(s))).spec;
}

/** Every sentence of lore-short voiced by a take 100 ms shorter than its window. */
function voicedAll(): FilmSpec {
  let s = lore();
  for (const scene of s.scenes) for (const x of scene.sentences) s = take(s, scene.id, x.id, x.endMs - x.startMs - 100);
  return s;
}

describe('the voice gates, from the spec', () => {
  it('fail a film nobody voiced, sentence by sentence, and skip what needs a take', () => {
    const lines = voiceLines(lore(), 'en');
    expect(lines).toHaveLength(8);
    const missing = gateVoiceMissing(lines, 'en');
    expect(missing.status).toBe('FAIL');
    expect(missing.measured).toBe('0 of 8 sentences voiced in en');
    expect(missing.detail[0]).toBe('s01.1 at 0.400 s: no take');
    expect(gateVoiceStale(lines, 'en').status).toBe('SKIP');
    expect(gateVoiceFit(lines, 'en').status).toBe('SKIP');
    expect(gateVoiceOverlap(lore(), 'en').status).toBe('SKIP');
  });

  it('pass a film voiced to fit', () => {
    const s = voicedAll();
    const lines = voiceLines(s, 'en');
    for (const r of [gateVoiceMissing(lines, 'en'), gateVoiceStale(lines, 'en'), gateVoiceFit(lines, 'en'), gateVoiceOverlap(s, 'en')]) {
      expect(r.status, `${r.id}: ${r.detail.join('; ')}`).toBe('PASS');
    }
  });

  it('fail a take that outlasts its sentence, and the overlap it makes with the next one', () => {
    // s01.1 is 400..1533 (1133 ms); s01.2 starts at 1833: a 1500 ms take runs 367 ms past its window and 67 ms into the next voice
    const s = take(voicedAll(), 's01', 's01.1', 1_500, 'vo/long.wav');
    const fit = gateVoiceFit(voiceLines(s, 'en'), 'en');
    expect(fit.status).toBe('FAIL');
    expect(fit.detail).toEqual(['s01.1 at 0.400 s: take t2 is 1500 ms, the window 1133 ms (367 ms over)']);
    const overlap = gateVoiceOverlap(s, 'en');
    expect(overlap.status).toBe('FAIL');
    expect(overlap.detail).toEqual(['s01.1 and s01.2 overlap for 67 ms from 1.833 s']);
  });

  it('fail a take whose sentence was rewritten after it was voiced', () => {
    let s = voicedAll();
    s = unwrap(sentenceSet(s, { sceneId: 's02', sentenceId: 's02.1', text: { en: 'Other words now.' } }, v(s))).spec;
    const r = gateVoiceStale(voiceLines(s, 'en'), 'en');
    expect(r.status).toBe('FAIL');
    expect(r.detail).toEqual(['s02.1 at 7.100 s: take t1 says other words than "Other words now."']);
  });
});

describe('the voice gates, with a take of the whole scene', () => {
  /** s01 of lore-short (6700 ms, no pause) read in one file: speech from 300 ms in the file, `durMs` long, at the first sentence. */
  const whole = (s: FilmSpec, durMs: number): FilmSpec =>
    unwrap(voiceTakeAdd(s, { sceneId: 's01', lang: 'en', take: { src: 'vo/s01.whole.wav', speechStartMs: 300, durMs, made: { adapter: 'fake' } } }, v(s))).spec;

  it('voices every sentence of its scene and is judged once, against the scene and its pause', () => {
    const s = whole(voicedAll(), 6_000);
    const lines = voiceLines(s, 'en');
    expect(lines.filter((l) => l.sceneId === 's01').map((l) => [l.take?.id, l.take?.scope])).toEqual([['w1', 'scene'], ['w1', 'scene']]);
    for (const r of [gateVoiceMissing(lines, 'en'), gateVoiceStale(lines, 'en'), gateVoiceFit(lines, 'en'), gateVoiceOverlap(s, 'en')]) {
      expect(r.status, `${r.id}: ${r.detail.join('; ')}`).toBe('PASS');
    }
    // 6 sentence takes elsewhere and one scene take: seven takes, not eight
    expect(gateVoiceFit(lines, 'en').measured).toBe('7 takes fit their windows');
  });

  it('fails a scene take that runs past its scene, and names the scene in the overlap it makes', () => {
    // from 400 ms for 6500 ms: it ends at 6900, 200 ms past s01 (6700 ms, no pause), before s02.1 starts (6700 + 400)
    const s = whole(voicedAll(), 6_500);
    const fit = gateVoiceFit(voiceLines(s, 'en'), 'en');
    expect(fit.status).toBe('FAIL');
    expect(fit.detail).toEqual(['scene s01: scene take w1 runs 200 ms past the scene and its pause']);
    expect(gateVoiceOverlap(s, 'en').status).toBe('PASS');
    const longer = whole(voicedAll(), 7_000);
    expect(gateVoiceOverlap(longer, 'en').detail).toEqual(['scene s01 and s02.1 overlap for 300 ms from 7.100 s']);
  });

  it('goes stale with the scene text', () => {
    const s0 = whole(voicedAll(), 6_000);
    const s = unwrap(sentenceSet(s0, { sceneId: 's01', sentenceId: 's01.1', text: { en: 'Other words.' } }, v(s0))).spec;
    const stale = gateVoiceStale(voiceLines(s, 'en'), 'en');
    expect(stale.status).toBe('FAIL');
    expect(stale.detail).toEqual(["scene s01: scene take w1 says other words than the scene's sentences have now"]);
  });
});

describe('voice over bed, on measured levels', () => {
  const at = { sentenceId: 's01.1', startMs: 400 };
  it(`passes ${DEFAULTS.voiceOverBedLu} LU apart and more, a silent bed and no bed under a clip`, () => {
    const r = gateVoiceOverBed([{ ...at, voiceLufs: -20, bedLufs: -30 }, { ...at, voiceLufs: -20, bedLufs: -60 }, { ...at, voiceLufs: -20, bedLufs: null }]);
    expect(r.status).toBe('PASS');
    expect(r.data.closestLu).toBe(10);
  });
  it('fails a bed closer than that, and a take that could not be measured', () => {
    const r = gateVoiceOverBed([{ ...at, voiceLufs: -20, bedLufs: -28 }, { ...at, sentenceId: 's01.2', voiceLufs: Number.NaN, bedLufs: null, why: '"vo.wav" is not on disk' }]);
    expect(r.status).toBe('FAIL');
    expect(r.detail).toEqual(['s01.1 at 0.400 s: voice -20.0 LUFS, bed -28.0 LUFS, 8.0 LU apart', 's01.2 at 0.400 s: could not be measured: "vo.wav" is not on disk (voice n/a, bed none LUFS)']);
  });
  it('skips a film without a bed', () => {
    expect(gateVoiceOverBed(null).status).toBe('SKIP');
  });
});

describe('gates sound, on files (needs ffmpeg)', () => {
  const exec = promisify(execFile);
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mml-voice-'));
    // a 997 Hz sine at -11 dBFS reads about -14 LUFS (fixtures.ts); the take is 1 s, the bed 40 s
    const tone = (seconds: number): string => `sine=f=997:r=48000:d=${seconds},volume=${0.2818 * 8}`;
    await exec('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', tone(1), join(dir, 'vo.wav')]);
    await exec('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', tone(40), join(dir, 'bed.wav')]);
    await exec('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', tone(6), join(dir, 'master.wav')]);
  }, 60_000);
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  /** lore-short with one voiced sentence (s01.1) over a bed at -4 dB, with or without a 9 dB duck. */
  async function film(duck: boolean): Promise<string> {
    let s = take(lore(), 's01', 's01.1', 1_000, 'vo.wav');
    s = unwrap(bedSet(s, { src: 'bed.wav', gainDb: -4, fadeInMs: 0, fadeOutMs: 0, ...(duck ? { duck: { depthDb: 9 } } : {}) }, v(s))).spec;
    const file = join(dir, duck ? 'ducked.json' : 'flat.json');
    await writeFile(file, JSON.stringify(s));
    return file;
  }

  it('measures the bed under the voice as the mix plays it: 4 LU apart flat, 13 LU apart under a 9 dB duck', async () => {
    const flat = (await checkSound(await film(false))).results.find((r) => r.id === 'voice-over-bed')!;
    const ducked = (await checkSound(await film(true))).results.find((r) => r.id === 'voice-over-bed')!;
    expect(flat.status).toBe('FAIL');
    expect(ducked.status).toBe('PASS');
    expect(flat.data.closestLu as number).toBeCloseTo(4, 0);
    expect(ducked.data.closestLu as number).toBeCloseTo(13, 0);
  });

  it('judges the master given, and exits 1 on a failing gate, 2 on a language the film does not have', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const file = await film(true);
    const code = await run(['sound', file, '--master', join(dir, 'master.wav'), '--json'], (l) => out.push(l), (l) => err.push(l));
    const report = JSON.parse(out.join('\n')) as { gates: Array<{ id: string; status: string }> };
    expect(Object.fromEntries(report.gates.map((g) => [g.id, g.status]))).toEqual({
      'voice-missing': 'FAIL', 'voice-stale': 'PASS', 'voice-fit': 'PASS', 'voice-overlap': 'PASS', 'voice-over-bed': 'PASS', loudness: 'PASS',
    });
    expect(code).toBe(1);
    expect(await run(['sound', file, '--lang', 'xx'], () => undefined, (l) => err.push(l))).toBe(2);
    expect(err.at(-1)).toBe('the film is in en, not "xx"');
  });
});
