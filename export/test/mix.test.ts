import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audioTimeline, bedSet, FilmSpecSchema, framePlace, layerAudioSet, sfxAdd, unwrap, voiceTakeAdd, type FilmSpec } from '@masia-media-lab/spec';
import loreShort from '@masia-media-lab/spec/examples/lore-short.json';
import { atempoChain, envelopeExpr, mixPlan, renderMix, type MixSource } from '../src/mix.ts';
import { ffmpegAvailable, run } from '../src/ffmpeg.ts';
import { renderReady } from './render-env.ts';

const v = (s: FilmSpec) => ({ expectedDraftVersion: s.draft.version });
const made = { adapter: 'fake' };

/** lore-short with a take on s01.1 (900 ms), an effect in s02 at 1 s, a muted video in s03, and a bed that ducks 12 dB. */
function sounded(): FilmSpec {
  let s = FilmSpecSchema.parse(structuredClone(loreShort));
  s = unwrap(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: { src: 'vo.wav', durMs: 900, made } }, v(s))).spec;
  s = unwrap(sfxAdd(s, { sceneId: 's02', sfx: { src: 'fx.wav', startMs: 1_000, durMs: 500, gainDb: -3 } }, v(s))).spec;
  s = unwrap(framePlace(s, { sceneId: 's03', src: 'clip.mp4', kind: 'video', layerId: 'clip' }, v(s))).spec;
  s = unwrap(layerAudioSet(s, { sceneId: 's03', layerId: 'clip', muted: true }, v(s))).spec;
  s = unwrap(bedSet(s, { src: 'bed.wav', gainDb: -10, fadeInMs: 1_000, fadeOutMs: 1_000, duck: { depthDb: 12, attackMs: 100, releaseMs: 200 } }, v(s))).spec;
  return s;
}

const everywhere = (): MixSource => ({ file: '/media/x.wav' });

describe('the mix plan', () => {
  it('is the same filter graph for the same spec, string for string', () => {
    const a = mixPlan(audioTimeline(sounded(), 'en'), (c) => ({ file: `/media/${c.src}` }));
    const b = mixPlan(audioTimeline(sounded(), 'en'), (c) => ({ file: `/media/${c.src}` }));
    expect(a.filter).toBe(b.filter);
    expect(a.inputs).toEqual(['/media/vo.wav', '/media/fx.wav', '/media/bed.wav']);
    expect(a.clips).toEqual(['voice:s01:s01.1:en:t1', 'sfx:s02:fx1', 'bed']);
    expect(a.filter).toContain('[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=end=0.900,asetpts=PTS-STARTPTS,adelay=delays=400:all=1[c0]');
    expect(a.filter).toContain('volume=-3dB,adelay=delays=7700:all=1[c1]');
    expect(a.filter).toMatch(/\[2:a\].*volume=-10dB,asetnsamples=n=256:p=0,volume='if\(lt\(t,0\),0,.*':eval=frame\[c2\]/);
    expect(a.filter).toContain('[c0][c1][c2]amix=inputs=3:normalize=0:duration=longest:dropout_transition=0,apad=whole_dur=');
  });

  it('plays a take of the whole scene from its speech start in the file', () => {
    let s = FilmSpecSchema.parse(structuredClone(loreShort));
    s = unwrap(voiceTakeAdd(s, { sceneId: 's01', lang: 'en', take: { src: 'whole.mp3', speechStartMs: 450, durMs: 6_000, made } }, v(s))).spec;
    const p = mixPlan(audioTimeline(s, 'en'), (c) => ({ file: `/media/${c.src}` }));
    expect(p.clips).toEqual(['voice:s01:en:w1']);
    expect(p.filter).toContain('atrim=start=0.450,asetpts=PTS-STARTPTS,atrim=end=6.000,asetpts=PTS-STARTPTS,adelay=delays=400:all=1[c0]');
  });

  it('leaves a missing file out with a warning, a muted layer and a silent video without one', () => {
    const p = mixPlan(audioTimeline(sounded(), 'en'), (c) => (c.src === 'fx.wav' ? { file: null } : { file: `/m/${c.src}`, hasAudio: c.src !== 'bed.wav' }));
    expect(p.clips).toEqual(['voice:s01:s01.1:en:t1']);
    expect(p.warnings).toEqual(['sfx:s02:fx1: "fx.wav" is not on disk; that clip is silent']);
    expect(p.filter).toContain('[c0]anull,apad');
  });

  it('cuts an excerpt: a clip that started before it starts inside its file, one outside it is left out', () => {
    const p = mixPlan(audioTimeline(sounded(), 'en'), everywhere, { fromMs: 600, toMs: 1_000 });
    expect(p.clips).toEqual(['voice:s01:s01.1:en:t1', 'bed']);
    expect(p.filter).toContain('[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start=0.200,asetpts=PTS-STARTPTS,atrim=end=0.400');
    expect(p.filter).toContain('apad=whole_dur=0.400,atrim=end=0.400');
  });

  it('is silent with no clip at all', () => {
    const plain = FilmSpecSchema.parse(structuredClone(loreShort));
    expect(mixPlan(audioTimeline(plain, 'en'), everywhere).filter).toBeNull();
  });
});

describe('the pieces', () => {
  it('chains atempo inside 0.5..2', () => {
    expect(atempoChain(1)).toEqual([]);
    expect(atempoChain(1.5)).toEqual(['atempo=1.5']);
    expect(atempoChain(4)).toEqual(['atempo=2', 'atempo=2']);
    expect(atempoChain(0.3)).toEqual(['atempo=0.5', 'atempo=0.6']);
  });

  it('writes an envelope as straight lines of t, holding its ends', () => {
    expect(envelopeExpr([{ tMs: 1_000, gain: 1 }, { tMs: 1_500, gain: 0.5 }], 1_000)).toBe('if(lt(t,0),1,if(lt(t,0.5),1+(-0.5)*(t-0)/0.5,0.5))');
  });
});

// Skips without ffmpeg, except under MML_REQUIRE_RENDER (as in CI), where a skip would hide the mix check.
describe('the mix, run (needs ffmpeg)', async () => {
  const has = renderReady((await ffmpegAvailable()) ? null : 'ffmpeg and ffprobe are not both on the PATH');
  let dir = '';
  beforeAll(async () => {
    if (!has) return;
    dir = mkdtempSync(join(tmpdir(), 'mml-mix-'));
    const make = (args: string[]) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', ...args]);
    // the voice is digital silence, so the ducked bed can be measured under it
    await make(['-i', 'anullsrc=r=24000:cl=mono', '-t', '0.9', join(dir, 'vo.wav')]);
    await make(['-i', 'sine=frequency=300:sample_rate=48000:duration=40', join(dir, 'bed.wav')]);
    await make(['-i', 'sine=frequency=1000:sample_rate=48000:duration=0.5', join(dir, 'fx.wav')]);
    writeFileSync(join(dir, 'film.json'), JSON.stringify(sounded()));
  });
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  /** RMS in dB of the left channel between two times of a 48 kHz WAV mix. */
  async function rmsDb(file: string, fromS: number, toS: number): Promise<number> {
    const r = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(fromS), '-to', String(toS), '-i', file, '-af', 'astats=metadata=1:reset=0,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-', '-f', 'null', '-']);
    const values = [...r.stdout.matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map((m) => Number(m[1]));
    return values.at(-1)!;
  }

  it.skipIf(!has)('ducks the bed under the voice by exactly the depth asked, the same bytes every run', async () => {
    const out = join(dir, 'mix.wav');
    const r = await renderMix({ specFile: join(dir, 'film.json'), out, toMs: 3_000 });
    expect(r.warnings).toEqual([]);
    expect(r.plan.clips).toEqual(['voice:s01:s01.1:en:t1', 'bed']);
    const open = await rmsDb(out, 2.0, 2.5);
    const ducked = await rmsDb(out, 1.05, 1.45); // after the 1 s fade-in, inside the duck (0.4..1.533 s)
    expect(open - ducked).toBeCloseTo(12, 0);
    const again = join(dir, 'again.wav');
    await renderMix({ specFile: join(dir, 'film.json'), out: again, toMs: 3_000 });
    expect(readFileSync(again).equals(readFileSync(out))).toBe(true);
  });

  it.skipIf(!has)('plays the rest when a file is missing, and brings the mix to a loudness', async () => {
    rmSync(join(dir, 'vo.wav'), { force: true });
    const r = await renderMix({ specFile: join(dir, 'film.json'), out: join(dir, 'loud.wav'), toMs: 10_000, loudness: -20 });
    expect(r.warnings[0]).toMatch(/voice:s01:s01\.1:en:t1: "vo\.wav" is not on disk/);
    expect(r.plan.clips).toEqual(['sfx:s02:fx1', 'bed']);
    expect(r.loudness!.after.integrated).toBeCloseTo(-20, 0);
    expect(r.loudness!.limited).toBe(false);
  });

  it.skipIf(!has)('holds the peaks under the ceiling with a limiter when the gain alone would take them past it, the length kept', async () => {
    const out = join(dir, 'limited.wav');
    const r = await renderMix({ specFile: join(dir, 'film.json'), out, toMs: 10_000, loudness: -6 });
    expect(r.loudness!.limited).toBe(true);
    expect(r.loudness!.after.truePeak).toBeLessThanOrEqual(-1);
    expect(r.loudness!.after.integrated).toBeGreaterThan(r.loudness!.before.integrated + 10);
    const probe = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration_ts', '-of', 'csv=p=0', out]);
    expect(Number(probe.stdout.trim())).toBe(480_000);
  });
});
