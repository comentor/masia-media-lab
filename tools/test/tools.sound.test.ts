import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AudioTimeline } from '@masia-media-lab/spec';
import { bench, type Bench } from './helpers';

let b: Bench;
beforeEach(async () => {
  b = await bench();
});
afterEach(async () => {
  await b.cleanup();
});

/** A sound file next to the film, so a src that names it is there. */
async function onDisk(src: string): Promise<void> {
  await mkdir(dirname(join(b.dir, src)), { recursive: true });
  await writeFile(join(b.dir, src), 'RIFF');
}

/** Preview a write, then apply it with the preview's planHash. */
async function applied(name: string, args: Record<string, unknown>) {
  const preview = await b.call(name, args);
  expect(preview, name).toMatchObject({ success: true, preview: true });
  return b.call(name, { ...args, apply: true, planHash: preview['planHash'] });
}

const takeArgs = { scene: 's01', sentence: 's01.1', lang: 'en', src: 'media/vo-s01.1.wav', durMs: 900, adapter: 'fake', voice: 'tone' };

describe('studio_voice_take_*', () => {
  it('adds a take only after a preview, then reads it back as ok', async () => {
    const preview = await b.call('studio_voice_take_add', takeArgs);
    expect(preview).toMatchObject({ success: true, preview: true });
    expect(await b.version()).toBe(0);
    const r = await b.call('studio_voice_take_add', { ...takeArgs, apply: true, planHash: preview['planHash'] });
    expect(r).toMatchObject({ success: true, draftVersion: 1 });
    expect(String(r.message)).toContain('900 ms take by fake (tone), picked');
    const read = await b.call('studio_audio_get', {});
    const sentences = read['sentences'] as Array<{ sentenceId: string; state: string; pick: string | null }>;
    expect(sentences.find((s) => s.sentenceId === 's01.1')).toMatchObject({ state: 'ok', pick: 't1' });
    expect(sentences.filter((s) => s.state === 'missing')).toHaveLength(sentences.length - 1);
    const tl = read['timeline'] as AudioTimeline;
    expect(tl.tracks[0]!.clips[0]).toMatchObject({ id: 'voice:s01:s01.1:en:t1', src: 'media/vo-s01.1.wav', startMs: 400, endMs: 1_300 });
  });

  it('picks and removes takes', async () => {
    await applied('studio_voice_take_add', takeArgs);
    await applied('studio_voice_take_add', { ...takeArgs, src: 'media/vo-b.wav', durMs: 800, pick: false });
    expect(await applied('studio_voice_take_pick', { scene: 's01', sentence: 's01.1', lang: 'en', take: 't2' })).toMatchObject({ success: true, message: 's01.1 (en) now plays take t2.' });
    const r = await applied('studio_voice_take_remove', { scene: 's01', sentence: 's01.1', lang: 'en', take: 't2' });
    expect(String(r.message)).toContain('take t1 is picked now');
    expect((await b.spec()).scenes[0]!.sentences[0]!.voice!['en']).toEqual(expect.objectContaining({ pick: 't1' }));
  });

  it('refuses an unknown take and a language the film does not have', async () => {
    expect(await b.call('studio_voice_take_pick', { scene: 's01', sentence: 's01.1', lang: 'en', take: 't9' })).toMatchObject({ success: false, code: 'TAKE_UNKNOWN' });
    expect(await b.call('studio_voice_take_add', { ...takeArgs, lang: 'fr' })).toMatchObject({ success: false, code: 'LANGUAGE_UNKNOWN' });
    expect(await b.call('studio_audio_get', { lang: 'fr' })).toMatchObject({ success: false, code: 'LANGUAGE_UNKNOWN' });
  });
});

describe('studio_sfx_*', () => {
  it('adds, moves and removes an effect', async () => {
    await onDisk('media/whoosh.wav');
    expect(await applied('studio_sfx_add', { scene: 's02', src: 'media/whoosh.wav', startMs: 1_000, durMs: 700, gainDb: -4 })).toMatchObject({ success: true });
    const tl = (await b.call('studio_audio_get', {}))['timeline'] as AudioTimeline;
    expect(tl.tracks[1]!.clips[0]).toMatchObject({ id: 'sfx:s02:fx1', gainDb: -4 });
    const moved = await applied('studio_sfx_set', { scene: 's02', sfx: 'fx1', startMs: 2_000 });
    expect(moved.message).toBe('fx1 of s02 plays at 2000 ms, -4 dB.');
    await applied('studio_sfx_remove', { scene: 's02', sfx: 'fx1' });
    const scene = (await b.spec()).scenes[1]!;
    expect(scene.sfx).toBeUndefined();
    expect(scene.artifacts).toBeUndefined();
  });

  it('refuses an effect past the end of its scene', async () => {
    await onDisk('a.wav');
    expect(await b.call('studio_sfx_add', { scene: 's02', src: 'a.wav', startMs: 99_000 })).toMatchObject({ success: false, code: 'WINDOW_OUT_OF_SCENE' });
    expect(await b.call('studio_sfx_set', { scene: 's02', sfx: 'fx9', gainDb: 0 })).toMatchObject({ success: false, code: 'SFX_UNKNOWN' });
  });

  it('refuses a src that is not on disk, in the preview already, and writes nothing', async () => {
    const r = await b.call('studio_sfx_add', { scene: 's02', src: 'media/nope.wav', startMs: 1_000 });
    expect(r).toMatchObject({ success: false, code: 'FILE_MISSING', details: { src: 'media/nope.wav' } });
    expect(String(r.message)).toContain('media/nope.wav');
    expect(await b.call('studio_sfx_add', { scene: 's02', src: 'media/nope.wav', startMs: 1_000, apply: true, planHash: 'x' })).toMatchObject({ code: 'FILE_MISSING' });
    expect(await b.version()).toBe(0);
    // A URL is the player's to fetch, not a file to look for.
    expect(await b.call('studio_sfx_add', { scene: 's02', src: 'https://example.org/whoosh.wav', startMs: 1_000 })).toMatchObject({ success: true, preview: true });
  });
});

describe('studio_mix_set', () => {
  it('sets the duck of the bed, and refuses a duck without a bed', async () => {
    expect(await b.call('studio_mix_set', { duck: { depthDb: 10 } })).toMatchObject({ success: false, code: 'NO_BED' });
    await applied('studio_bed_set', { src: 'media/bed.mp3' });
    const r = await applied('studio_mix_set', { duck: { depthDb: 10 } });
    expect(r.message).toBe('The bed ducks 10 dB under the voice (attack 200 ms, release 500 ms).');
    expect((await b.spec()).bed!.duck).toEqual({ depthDb: 10, attackMs: 200, releaseMs: 500 });
  });

  it('sets a video layer\'s own sound and refuses two things at once', async () => {
    expect(await b.call('studio_frame_place', { scene: 's02', src: 'a.mp4', kind: 'video', layer: 'plate' })).toMatchObject({ success: true });
    const r = await applied('studio_mix_set', { scene: 's02', layer: 'plate', gainDb: -12 });
    expect(r).toMatchObject({ success: true });
    expect((await b.spec()).scenes[1]!.layers.find((l) => l.id === 'plate')!.audio).toEqual({ gainDb: -12 });
    expect(await b.call('studio_mix_set', { duck: null, scene: 's02', layer: 'plate', muted: true })).toMatchObject({ success: false, code: 'BAD_ARGS' });
    expect(await b.call('studio_mix_set', { scene: 's02', layer: 'sky', muted: true })).toMatchObject({ success: false, code: 'NOT_VIDEO' });
  });
});
