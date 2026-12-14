import { afterEach, describe, expect, it } from 'vitest';
import {
  audioRead, audioTimeline, bedSet, dbToGain, framePlace, gainAt, layerAudioSet, planSceneSplit, planScenesRenumber, registerEngineEvents, sceneSplit, scenesRenumber,
  sceneText, sentenceSet, sfxAdd, sfxRemove, sfxSet, textHashOf, timelineClips, validate, voiceTakeAdd, voiceTakePick, voiceTakeRemove,
  type AudioReadResult, type FilmSpec,
} from '../src/index.ts';
import { deepFreeze, edit, loadExample, ok, refused, V0 } from './helpers.ts';

const base = (): FilmSpec => deepFreeze(loadExample('lore-short'));
const made = { adapter: 'fake', voice: 'tone', seed: 1 };
const take = (durMs: number, extra: Record<string, unknown> = {}) => ({ src: 'media/vo.wav', durMs, made, ...extra });
const v = (spec: FilmSpec) => ({ expectedDraftVersion: spec.draft.version });

/** lore-short with one take on s01.1 (t1, 900 ms) and one on s02.1 (t1, 3000 ms). */
function voiced(): FilmSpec {
  let s = ok(voiceTakeAdd(base(), { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(900) }, V0)).spec;
  s = ok(voiceTakeAdd(s, { sceneId: 's02', sentenceId: 's02.1', lang: 'en', take: take(3_000) }, v(s))).spec;
  return deepFreeze(s);
}

const undo: Array<() => void> = [];
afterEach(() => {
  while (undo.length) undo.pop()!();
});

describe('voice takes', () => {
  it('adds a take as a new audio artifact, picks it and keeps the hash of the text it reads', () => {
    const r = ok(voiceTakeAdd(base(), { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(900) }, V0));
    const scene = r.spec.scenes[0]!;
    const sentence = scene.sentences[0]!;
    expect(sentence.voice!.en!.pick).toBe('t1');
    expect(sentence.voice!.en!.takes[0]).toMatchObject({ id: 't1', artifact: 'vo.s01.1.en.t1', durMs: 900, made: { adapter: 'fake', textHash: textHashOf(sentence.text.en!) } });
    expect(scene.artifacts).toEqual([{ id: 'vo.s01.1.en.t1', kind: 'audio', title: 'Voice s01.1 (en) take t1', src: 'media/vo.wav' }]);
    expect(r.changes.map((c) => c.kind)).toEqual(['artifact.attach', 'take.add']);
    expect(r.spec.draft.version).toBe(1);
    expect(validate(r.spec).filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('numbers takes t1, t2 and leaves the pick alone with pick: false', () => {
    const s = voiced();
    const r = ok(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(800), pick: false }, v(s)));
    const voice = r.spec.scenes[0]!.sentences[0]!.voice!.en!;
    expect(voice.takes.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(voice.pick).toBe('t1');
    expect(r.spec.scenes[0]!.artifacts!.map((a) => a.id)).toEqual(['vo.s01.1.en.t1', 'vo.s01.1.en.t2']);
  });

  it('can name an existing audio artifact instead of a file', () => {
    const s = voiced();
    const r = ok(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.2', lang: 'en', take: { artifact: 'vo.s01.1.en.t1', durMs: 900, made } }, v(s)));
    expect(r.changes.map((c) => c.kind)).toEqual(['take.add']);
    expect(r.spec.scenes[0]!.artifacts).toHaveLength(1);
  });

  it('refuses a take it cannot place', () => {
    const s = voiced();
    refused(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'de', take: take(900) }, v(s)), 'LANGUAGE_UNKNOWN');
    refused(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's09.1', lang: 'en', take: take(900) }, v(s)), 'SENTENCE_UNKNOWN');
    refused(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(900, { id: 't1' }) }, v(s)), 'ID_TAKEN');
    refused(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: { ...take(900), artifact: 'x' } }, v(s)), 'BAD_ARGS');
    refused(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: { artifact: 'nope', durMs: 900, made } }, v(s)), 'ARTIFACT_UNKNOWN');
    refused(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(900, { gainDb: 40 }) }, v(s)), 'BAD_ARGS');
    refused(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(900) }, V0), 'STALE_DRAFT');
    const two = { ...s, languages: ['en', 'uk'] };
    refused(voiceTakeAdd(two, { sceneId: 's01', sentenceId: 's01.1', lang: 'uk', take: take(900) }, v(s)), 'TEXT_MISSING');
    const img = ok(framePlace(s, { sceneId: 's01', src: 'a.jpg', kind: 'image' }, v(s))).spec;
    const withTexture = edit(img, (d) => {
      d.scenes[0]!.artifacts!.push({ id: 'tex', kind: 'texture', title: 'Sea', src: 'sea.webp' });
    });
    refused(voiceTakeAdd(withTexture, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: { artifact: 'tex', durMs: 900, made } }, v(img)), 'ARTIFACT_ILLEGAL');
  });

  it('marks a take stale once the sentence says other words', () => {
    const s = voiced();
    expect(timelineClips(audioTimeline(s, 'en')).find((c) => c.sentenceId === 's01.1')!.stale).toBeUndefined();
    const changed = ok(sentenceSet(s, { sceneId: 's01', sentenceId: 's01.1', text: { en: 'Other words.' } }, v(s))).spec;
    expect(timelineClips(audioTimeline(changed, 'en')).find((c) => c.sentenceId === 's01.1')!.stale).toBe(true);
    const read = audioRead(changed, {}) as AudioReadResult;
    expect(read.sentences.find((x) => x.sentenceId === 's01.1')!.state).toBe('stale');
  });

  it('picks a take; picking the picked one is a no-op', () => {
    const s0 = voiced();
    const s = ok(voiceTakeAdd(s0, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(700), pick: false }, v(s0))).spec;
    const r = ok(voiceTakePick(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', takeId: 't2' }, v(s)));
    expect(r.spec.scenes[0]!.sentences[0]!.voice!.en!.pick).toBe('t2');
    expect(r.changes).toEqual([{ kind: 'take.pick', sceneId: 's01', field: 's01.1.voice.en.pick', from: 't1', to: 't2' }]);
    const same = ok(voiceTakePick(r.spec, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', takeId: 't2' }, v(r.spec)));
    expect(same.changes).toEqual([]);
    expect(same.spec.draft.version).toBe(r.spec.draft.version);
    refused(voiceTakePick(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', takeId: 't7' }, v(s)), 'TAKE_UNKNOWN');
  });

  it('removes a take: the newest remaining one is picked, its unused artifact is detached', () => {
    const s0 = voiced();
    const s1 = ok(voiceTakeAdd(s0, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(700) }, v(s0))).spec;
    const s2 = ok(voiceTakeAdd(s1, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(600), pick: false }, v(s1))).spec;
    const r = ok(voiceTakeRemove(s2, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', takeId: 't2' }, v(s2)));
    const voice = r.spec.scenes[0]!.sentences[0]!.voice!.en!;
    expect(voice.takes.map((t) => t.id)).toEqual(['t1', 't3']);
    expect(voice.pick).toBe('t3');
    expect(r.changes.map((c) => c.kind)).toEqual(['take.remove', 'artifact.detach']);
    expect(r.spec.scenes[0]!.artifacts!.map((a) => a.id)).toEqual(['vo.s01.1.en.t1', 'vo.s01.1.en.t3']);
    const kept = ok(voiceTakeRemove(s2, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', takeId: 't2', keepArtifact: true }, v(s2)));
    expect(kept.spec.scenes[0]!.artifacts).toHaveLength(3);
  });

  it('removing the last take drops the language and the voice', () => {
    const s = voiced();
    const r = ok(voiceTakeRemove(s, { sceneId: 's01', sentenceId: 's01.1', lang: 'en', takeId: 't1' }, v(s)));
    expect(r.spec.scenes[0]!.sentences[0]!.voice).toBeUndefined();
    expect(r.spec.scenes[0]!.artifacts).toBeUndefined();
  });
});

describe('sound effects', () => {
  it('adds, moves and removes an effect', () => {
    const s = base();
    const a = ok(sfxAdd(s, { sceneId: 's02', sfx: { src: 'media/whoosh.wav', startMs: 1_000, durMs: 800, gainDb: -3 } }, V0));
    expect(a.spec.scenes[1]!.sfx).toEqual([{ id: 'fx1', artifact: 'sfx.fx1', startMs: 1_000, gainDb: -3, durMs: 800 }]);
    expect(a.spec.scenes[1]!.artifacts![0]).toMatchObject({ id: 'sfx.fx1', kind: 'audio', src: 'media/whoosh.wav' });
    const b = ok(sfxSet(a.spec, { sceneId: 's02', sfxId: 'fx1', patch: { startMs: 2_000, gainDb: -6.04 } }, v(a.spec)));
    expect(b.spec.scenes[1]!.sfx![0]).toMatchObject({ startMs: 2_000, gainDb: -6 });
    expect(b.changes.map((c) => c.field)).toEqual(['sfx.fx1.startMs', 'sfx.fx1.gainDb']);
    const same = ok(sfxSet(b.spec, { sceneId: 's02', sfxId: 'fx1', patch: { startMs: 2_000 } }, v(b.spec)));
    expect(same.changes).toEqual([]);
    const c = ok(sfxRemove(b.spec, { sceneId: 's02', sfxId: 'fx1' }, v(b.spec)));
    expect(c.spec.scenes[1]!.sfx).toBeUndefined();
    expect(c.spec.scenes[1]!.artifacts).toBeUndefined();
    expect(c.changes.map((x) => x.kind)).toEqual(['sfx.remove', 'artifact.detach']);
  });

  it('refuses an effect outside its scene, on an unknown layer, or unknown', () => {
    const s = base();
    refused(sfxAdd(s, { sceneId: 's02', sfx: { src: 'a.wav', startMs: 7_500 } }, V0), 'WINDOW_OUT_OF_SCENE');
    refused(sfxAdd(s, { sceneId: 's02', sfx: { src: 'a.wav', startMs: 0, anchor: { layerId: 'nope', event: 'pass' } } }, V0), 'LAYER_UNKNOWN');
    refused(sfxAdd(s, { sceneId: 's02', sfx: { src: 'a.wav', startMs: 0, gainDb: -99 } }, V0), 'BAD_ARGS');
    refused(sfxSet(s, { sceneId: 's02', sfxId: 'fx1', patch: { gainDb: 0 } }, V0), 'SFX_UNKNOWN');
    refused(sfxRemove(s, { sceneId: 's02', sfxId: 'fx1' }, V0), 'SFX_UNKNOWN');
  });

  it('plays an anchored effect at its engine event, and at startMs when the event is not there', () => {
    undo.push(registerEngineEvents('traffic', (_p, windowMs) => ({ pass: windowMs / 2, late: windowMs + 10 })));
    const s = ok(sfxAdd(base(), { sceneId: 's02', sfx: { src: 'a.wav', startMs: 100, durMs: 500, anchor: { layerId: 'highway', event: 'pass', offsetMs: -50 } } }, V0)).spec;
    const fx = audioTimeline(s, 'en').tracks[1]!.clips[0]!;
    // s02 starts after s01 (6700 ms); the highway runs 0..7500, so `pass` is at 3750
    expect(fx).toMatchObject({ id: 'sfx:s02:fx1', startMs: 6_700 + 3_750 - 50, endMs: 6_700 + 3_700 + 500 });
    expect(fx.anchorMissed).toBeUndefined();
    const late = ok(sfxSet(s, { sceneId: 's02', sfxId: 'fx1', patch: { anchor: { layerId: 'highway', event: 'late' } } }, v(s))).spec;
    expect(audioTimeline(late, 'en').tracks[1]!.clips[0]).toMatchObject({ startMs: 6_800, anchorMissed: true });
    const off = ok(sfxSet(s, { sceneId: 's02', sfxId: 'fx1', patch: { anchor: null } }, v(s))).spec;
    expect(off.scenes[1]!.sfx![0]!.anchor).toBeUndefined();
  });
});

describe('layer sound', () => {
  it('sets the gain of a video layer and mutes it; refuses other layers', () => {
    const s = ok(framePlace(base(), { sceneId: 's01', src: 'clip.mp4', kind: 'video', layerId: 'clip' }, V0)).spec;
    const a = ok(layerAudioSet(s, { sceneId: 's01', layerId: 'clip', gainDb: -12 }, v(s)));
    expect(a.spec.scenes[0]!.layers.find((l) => l.id === 'clip')!.audio).toEqual({ gainDb: -12 });
    const m = ok(layerAudioSet(a.spec, { sceneId: 's01', layerId: 'clip', muted: true }, v(a.spec)));
    expect(m.spec.scenes[0]!.layers.find((l) => l.id === 'clip')!.audio).toEqual({ gainDb: -12, muted: true });
    const clip = audioTimeline(m.spec, 'en').tracks[2]!.clips[0]!;
    expect(clip).toMatchObject({ id: 'footage:s01:clip', src: 'clip.mp4', startMs: 0, endMs: 6_700, gainDb: -12, muted: true });
    const back = ok(layerAudioSet(m.spec, { sceneId: 's01', layerId: 'clip', gainDb: 0, muted: false }, v(m.spec)));
    expect(back.spec.scenes[0]!.layers.find((l) => l.id === 'clip')!.audio).toBeUndefined();
    refused(layerAudioSet(s, { sceneId: 's01', layerId: 'sky', muted: true }, v(s)), 'NOT_VIDEO');
    refused(layerAudioSet(s, { sceneId: 's01', layerId: 'clip' }, v(s)), 'BAD_ARGS');
  });
});

describe('bed file', () => {
  it('keeps the hash and peaks of its file into the bed clip, while the bed keeps that file', () => {
    const sha256 = 'a'.repeat(64);
    const s0 = edit(base(), (f) => {
      f.bed = { src: 'bed.mp3', sha256, peaks: 'media/bed.json', gainDb: -14, fadeInMs: 0, fadeOutMs: 0 };
    });
    expect(validate(s0).filter((p) => p.severity === 'error')).toEqual([]);
    const tl = audioTimeline(s0, 'en');
    expect(tl.tracks.flatMap((t) => t.clips).find((c) => c.id === 'bed')).toMatchObject({ id: 'bed', src: 'bed.mp3', sha256, peaks: 'media/bed.json' });
    // the same file, quieter: still its peaks; the same values again: no change at all
    const quieter = ok(bedSet(s0, { gainDb: -18 }, v(s0))).spec;
    expect(quieter.bed).toMatchObject({ sha256, peaks: 'media/bed.json', gainDb: -18 });
    expect(ok(bedSet(quieter, { gainDb: -18 }, v(quieter))).changes).toEqual([]);
    // another file: those peaks were of the old one
    const other = ok(bedSet(quieter, { src: 'other.mp3' }, v(quieter))).spec;
    expect(other.bed).not.toHaveProperty('sha256');
    expect(other.bed).not.toHaveProperty('peaks');
    expect(validate(edit(s0, (f) => { f.bed!.sha256 = 'nope'; })).some((p) => p.severity === 'error')).toBe(true);
  });
});

describe('bed duck', () => {
  it('fills a duck from the defaults, changes one number, and takes it off with null', () => {
    const a = ok(bedSet(base(), { src: 'bed.mp3', duck: {} }, V0));
    expect(a.spec.bed!.duck).toEqual({ depthDb: 9, attackMs: 200, releaseMs: 500 });
    const b = ok(bedSet(a.spec, { duck: { depthDb: 12 } }, v(a.spec)));
    expect(b.spec.bed).toMatchObject({ src: 'bed.mp3', duck: { depthDb: 12, attackMs: 200, releaseMs: 500 } });
    const c = ok(bedSet(b.spec, { duck: null }, v(b.spec)));
    expect(c.spec.bed!.duck).toBeUndefined();
    refused(bedSet(base(), { duck: { depthDb: 6 } }, V0), 'NO_BED');
    refused(bedSet(a.spec, { duck: { depthDb: 60 } }, v(a.spec)), 'BAD_ARGS');
  });

  it('ducks the bed under every voiced sentence, exactly as deep as asked', () => {
    const s0 = voiced();
    const s = ok(bedSet(s0, { src: 'bed.mp3', fadeInMs: 0, fadeOutMs: 0, duck: { depthDb: 12, attackMs: 100, releaseMs: 200 } }, v(s0))).spec;
    const tl = audioTimeline(s, 'en');
    const bed = tl.tracks[3]!.clips[0]!;
    expect(bed).toMatchObject({ id: 'bed', startMs: 0, endMs: tl.durationMs });
    const low = Math.round(dbToGain(-12) * 1000) / 1000;
    // s01.1 runs 400..1533; nothing before it is ducked
    expect(gainAt(bed.envelope, 200)).toBe(1);
    expect(gainAt(bed.envelope, 300)).toBe(1);
    expect(gainAt(bed.envelope, 400)).toBeCloseTo(low, 3);
    expect(gainAt(bed.envelope, 1_000)).toBeCloseTo(low, 3);
    // s01.2 has no take yet: only the voiced sentences duck the bed
    expect(tl.duckWindows).toEqual([{ startMs: 400, endMs: 1_533 }, { startMs: 6_700 + 400, endMs: 6_700 + 3_867 }]);
    expect(gainAt(bed.envelope, 1_633)).toBeCloseTo((low + 1) / 2, 3);
    expect(gainAt(bed.envelope, 1_733)).toBe(1);
    // two windows closer than attack + release merge: the bed stays down between them
    const near = ok(voiceTakeAdd(s, { sceneId: 's01', sentenceId: 's01.2', lang: 'en', take: take(2_000) }, v(s))).spec;
    expect(audioTimeline(near, 'en').duckWindows[0]).toEqual({ startMs: 400, endMs: 6_166 });
    expect(gainAt(audioTimeline(near, 'en').tracks[3]!.clips[0]!.envelope, 1_700)).toBeCloseTo(low, 3);
    // no duck: a flat bed
    const flat = ok(bedSet(s, { duck: null }, v(s))).spec;
    expect(audioTimeline(flat, 'en').tracks[3]!.clips[0]!.envelope).toBeUndefined();
  });

  it('extends a duck window to the end of a take that outlasts its sentence', () => {
    const s0 = ok(voiceTakeAdd(base(), { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: take(1_400) }, V0)).spec;
    const s = ok(bedSet(s0, { src: 'bed.mp3', duck: { attackMs: 0, releaseMs: 0 } }, v(s0))).spec;
    expect(audioTimeline(s, 'en').duckWindows[0]).toEqual({ startMs: 400, endMs: 1_800 });
  });
});

describe('audioTimeline', () => {
  it('lays the picked takes out in film time, four tracks always, deterministic', () => {
    const s = voiced();
    const tl = audioTimeline(s, 'en');
    expect(tl.tracks.map((t) => t.kind)).toEqual(['voice', 'sfx', 'footage', 'bed']);
    expect(tl.tracks[0]!.clips.map((c) => [c.id, c.startMs, c.endMs])).toEqual([
      ['voice:s01:s01.1:en:t1', 400, 1_300],
      ['voice:s02:s02.1:en:t1', 6_700 + 400, 6_700 + 3_400],
    ]);
    expect(JSON.stringify(audioTimeline(s, 'en'))).toBe(JSON.stringify(tl));
  });

  it('leaves parked scenes out and closes the gap', () => {
    const s = edit(voiced(), (d) => {
      d.scenes[0]!.parked = true;
    });
    expect(audioTimeline(s, 'en').tracks[0]!.clips.map((c) => [c.sceneId, c.startMs])).toEqual([['s02', 400]]);
  });

  it('gives a retimed video one footage clip per segment', () => {
    const s = edit(ok(framePlace(base(), { sceneId: 's01', src: 'clip.mp4', kind: 'video', layerId: 'clip', startMs: 0, endMs: 3_000 }, V0)).spec, (d) => {
      d.scenes[0]!.layers.find((l) => l.id === 'clip')!.video = { rate: 1, segments: [{ fromMs: 0, toMs: 1_000, rate: 1 }, { fromMs: 1_000, toMs: 5_000, rate: 2 }] };
    });
    expect(audioTimeline(s, 'en').tracks[2]!.clips.map((c) => [c.id, c.startMs, c.endMs, c.offsetMs, c.rate])).toEqual([
      ['footage:s01:clip:0', 0, 1_000, 0, 1],
      ['footage:s01:clip:1', 1_000, 3_000, 1_000, 2],
    ]);
  });
});

describe('validate (sound)', () => {
  it('flags takes, picks, effects and layer sound that do not hold together', () => {
    const s = edit(voiced(), (d) => {
      const sc = d.scenes[0]!;
      sc.sentences[0]!.voice!.en!.pick = 'gone';
      sc.sentences[1]!.voice = { en: { takes: [{ id: 't1', artifact: 'missing', durMs: 500, made: { adapter: 'fake', textHash: textHashOf('x') } }] } };
      sc.sfx = [{ id: 'fx1', artifact: 'vo.s01.1.en.t1', startMs: 9_000, gainDb: 0 }, { id: 'fx2', artifact: 'vo.s01.1.en.t1', startMs: 0, gainDb: 0, anchor: { layerId: 'nope', event: 'x' } }];
      sc.layers[0]!.audio = { gainDb: -3 };
    });
    const kinds = validate(s).filter((p) => p.severity === 'error').map((p) => p.kind);
    expect(kinds).toEqual(expect.arrayContaining(['voice-pick-unknown', 'voice-take-artifact', 'sfx-outside-scene', 'sfx-anchor-unknown', 'layer-audio']));
  });

  it('refuses an op that would leave its scene invalid', () => {
    const s = edit(voiced(), (d) => {
      d.scenes[0]!.artifacts!.push({ id: 'img', kind: 'image', title: 'x', src: 'x.jpg' });
    });
    refused(sfxAdd(s, { sceneId: 's01', sfx: { artifact: 'img', startMs: 0 } }, v(s)), 'ARTIFACT_ILLEGAL');
  });
});

describe('split and renumber carry the sound along', () => {
  it('moves an effect after the cut to the new scene', () => {
    const s0 = ok(sfxAdd(base(), { sceneId: 's01', sfx: { src: 'a.wav', startMs: 200 } }, V0)).spec;
    const s = ok(sfxAdd(s0, { sceneId: 's01', sfx: { src: 'b.wav', startMs: 3_000 } }, v(s0))).spec;
    const plan = planSceneSplit(s, { id: 's01', beforeSentence: 's01.2' }) as { ok: true; planHash: string; plan: { cutMs: number } };
    const r = ok(sceneSplit(s, { id: 's01', beforeSentence: 's01.2', planHash: plan.planHash }, v(s)));
    const [head, tail] = r.spec.scenes;
    expect(head!.sfx!.map((f) => f.id)).toEqual(['fx1']);
    expect(tail!.sfx!.map((f) => [f.id, f.startMs])).toEqual([['fx2', 3_000 - plan.plan.cutMs]]);
    expect(tail!.artifacts!.map((a) => a.id)).toContain(tail!.sfx![0]!.artifact);
    expect(validate(r.spec).filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('renumbering keeps takes and effects playable', () => {
    const s0 = voiced();
    const s = edit(ok(sfxAdd(s0, { sceneId: 's02', sfx: { src: 'a.wav', startMs: 0, anchor: { layerId: 'highway', event: 'pass' } } }, v(s0))).spec, (d) => {
      d.scenes = [d.scenes[1]!, d.scenes[0]!, d.scenes[2]!, d.scenes[3]!];
    });
    const plan = planScenesRenumber(s, {}) as { ok: true; planHash: string };
    const r = ok(scenesRenumber(s, { planHash: plan.planHash }, v(s)));
    expect(r.spec.scenes[0]!.id).toBe('s01');
    expect(r.spec.scenes[0]!.sfx![0]!.anchor!.layerId).toBe('highway');
    expect(timelineClips(audioTimeline(r.spec, 'en')).filter((c) => c.track === 'voice').map((c) => c.sentenceId)).toEqual(['s01.1', 's02.1']);
    expect(validate(r.spec).filter((p) => p.severity === 'error')).toEqual([]);
  });
});

describe('audioRead', () => {
  it('reports the state of every sentence: ok, missing, too-long', () => {
    const s0 = voiced();
    const s = ok(voiceTakeAdd(s0, { sceneId: 's03', sentenceId: 's03.1', lang: 'en', take: take(4_000) }, v(s0))).spec;
    const r = audioRead(s, { lang: 'en' }) as AudioReadResult;
    expect(r.ok).toBe(true);
    const state = Object.fromEntries(r.sentences.map((x) => [x.sentenceId, x.state]));
    expect(state).toMatchObject({ 's01.1': 'ok', 's01.2': 'missing', 's02.1': 'ok', 's03.1': 'too-long' });
    expect(r.timeline.format).toBe('mml-audio/1');
    refused(audioRead(s, { lang: 'de' }), 'LANGUAGE_UNKNOWN');
  });
});

describe('scene takes (one file for the whole scene)', () => {
  /** s01 of lore-short read in one file: speech from 500 ms in the file, the two sentences marked on the file's clock. */
  const sceneTake = (extra: Record<string, unknown> = {}) => ({
    src: 'https://example.org/vo/s01.en.mp3', durMs: 5_800, speechStartMs: 500,
    marks: [{ sentence: 's01.1', startMs: 500, endMs: 1_600 }, { sentence: 's01.2', startMs: 1_900, endMs: 6_200 }],
    made: { adapter: 'published', voice: 'narrator' }, ...extra,
  });
  const addWhole = (s: FilmSpec, extra: Record<string, unknown> = {}) => ok(voiceTakeAdd(s, { sceneId: 's01', lang: 'en', take: sceneTake(extra) }, v(s))).spec;

  it('adds a take without a sentence to the scene, hashing the scene text it reads', () => {
    const s = addWhole(base());
    const scene = s.scenes[0]!;
    expect(scene.voice!.en).toMatchObject({ pick: 'w1', takes: [{ id: 'w1', artifact: 'vo.s01.en.w1', speechStartMs: 500, durMs: 5_800, made: { textHash: textHashOf(sceneText(scene, 'en')) } }] });
    expect(scene.artifacts!.map((a) => a.src)).toEqual(['https://example.org/vo/s01.en.mp3']);
    expect(validate(s).filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('plays as one voice clip from its speech start, with its marks in film time', () => {
    const s = addWhole(base());
    const clips = audioTimeline(s, 'en').tracks[0]!.clips;
    // atMs is left out: the speech starts with the scene's first sentence (400 ms)
    expect(clips[0]).toMatchObject({
      id: 'voice:s01:en:w1', scope: 'scene', src: 'https://example.org/vo/s01.en.mp3', startMs: 400, endMs: 6_200, offsetMs: 500, sceneId: 's01', takeId: 'w1',
      marks: [{ sentenceId: 's01.1', startMs: 400, endMs: 1_500 }, { sentenceId: 's01.2', startMs: 1_800, endMs: 6_100 }],
    });
    expect(clips[0]!.sentenceId).toBeUndefined();
    expect(clips[0]!.stale).toBeUndefined();
    const at = ok(voiceTakeAdd(base(), { sceneId: 's01', lang: 'en', take: sceneTake({ atMs: 0 }) }, V0)).spec;
    expect(audioTimeline(at, 'en').tracks[0]!.clips[0]).toMatchObject({ startMs: 0, endMs: 5_800, offsetMs: 500 });
  });

  it('wins over the sentence takes of its scene in its language; removing it brings them back', () => {
    const s = addWhole(voiced());
    const ids = (f: FilmSpec): string[] => audioTimeline(f, 'en').tracks[0]!.clips.map((c) => c.id);
    expect(ids(voiced())).toEqual(['voice:s01:s01.1:en:t1', 'voice:s02:s02.1:en:t1']);
    expect(ids(s)).toEqual(['voice:s01:en:w1', 'voice:s02:s02.1:en:t1']);
    // the sentence take is still in the spec, silent
    expect(s.scenes[0]!.sentences[0]!.voice!.en!.takes).toHaveLength(1);
    const r = audioRead(s, { lang: 'en' }) as AudioReadResult;
    expect(r.scenes).toMatchObject([{ sceneId: 's01', pick: 'w1', state: 'ok', overMs: 0 }]);
    expect(r.sentences.filter((x) => x.sceneId === 's01').map((x) => [x.sentenceId, x.scope, x.state, x.pick])).toEqual([['s01.1', 'scene', 'ok', 'w1'], ['s01.2', 'scene', 'ok', 'w1']]);
    const back = ok(voiceTakeRemove(s, { sceneId: 's01', lang: 'en', takeId: 'w1' }, v(s)));
    expect(back.spec.scenes[0]!.voice).toBeUndefined();
    expect(back.spec.scenes[0]!.artifacts!.map((a) => a.id)).toEqual(['vo.s01.1.en.t1']);
    expect(ids(back.spec)).toEqual(ids(voiced()));
  });

  it('goes stale when any sentence of the scene says other words; picks among scene takes', () => {
    const s1 = addWhole(addWhole(base()), { atMs: 0 });
    expect(s1.scenes[0]!.voice!.en!.pick).toBe('w2');
    const s2 = ok(voiceTakePick(s1, { sceneId: 's01', lang: 'en', takeId: 'w1' }, v(s1))).spec;
    expect(audioTimeline(s2, 'en').tracks[0]!.clips[0]!.takeId).toBe('w1');
    const s3 = ok(sentenceSet(s2, { sceneId: 's01', sentenceId: 's01.2', text: { en: 'Other words.' } }, v(s2))).spec;
    expect(audioTimeline(s3, 'en').tracks[0]!.clips[0]!.stale).toBe(true);
    expect((audioRead(s3, { lang: 'en' }) as AudioReadResult).scenes[0]!.state).toBe('stale');
  });

  it('refuses what a scene take cannot carry, and validate flags marks and picks that do not hold', () => {
    refused(voiceTakeAdd(base(), { sceneId: 's01', sentenceId: 's01.1', lang: 'en', take: sceneTake() }, V0), 'BAD_ARGS');
    refused(voiceTakeAdd(base(), { sceneId: 's01', lang: 'de', take: sceneTake() }, V0), 'LANGUAGE_UNKNOWN');
    refused(voiceTakePick(addWhole(base()), { sceneId: 's01', lang: 'en', takeId: 'w9' }, v(addWhole(base()))), 'TAKE_UNKNOWN');
    const bad = edit(addWhole(base()), (d) => {
      const t = d.scenes[0]!.voice!.en!;
      t.takes[0]!.marks![0]!.sentence = 's09.1';
      t.pick = 'nope';
    });
    expect(validate(bad).map((p) => p.kind).sort()).toEqual(['scene-take-marks', 'voice-pick-unknown']);
  });

  it('a split cuts the take at the mark of the chosen sentence; both halves play where they played', () => {
    const s = addWhole(base());
    const before = audioTimeline(s, 'en').tracks[0]!.clips[0]!;
    const plan = planSceneSplit(s, { id: 's01', beforeSentence: 's01.2' }) as { ok: true; planHash: string; plan: { cutMs: number } };
    const r = ok(sceneSplit(s, { id: 's01', beforeSentence: 's01.2', planHash: plan.planHash }, v(s)));
    const [head, tail] = r.spec.scenes;
    expect(head!.voice!.en!.takes[0]).toMatchObject({ speechStartMs: 500, durMs: 1_400, marks: [{ sentence: 's01.1' }] });
    expect(tail!.voice!.en!.takes[0]).toMatchObject({ speechStartMs: 1_900, durMs: 4_400, marks: [{ sentence: tail!.sentences[0]!.id }] });
    const clips = audioTimeline(r.spec, 'en').tracks[0]!.clips;
    expect(clips.map((c) => [c.startMs, c.endMs, c.offsetMs, c.stale ?? false])).toEqual([[before.startMs, 1_800, 500, false], [1_800, before.endMs, 1_900, false]]);
    expect(validate(r.spec).filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('a split keeps the take whole with the head when the tail\'s speech would start after the tail scene ends', () => {
    const dur = base().scenes[0]!.durMs;
    // the file reads s01.2 50 ms after the scene ends (a take longer than its scene)
    const late = 500 + dur - 400 + 50;
    const s = addWhole(base(), { durMs: late + 300 - 500, marks: [{ sentence: 's01.1', startMs: 500, endMs: 1_600 }, { sentence: 's01.2', startMs: late, endMs: late + 300 }] });
    const plan = planSceneSplit(s, { id: 's01', beforeSentence: 's01.2' }) as { ok: true; planHash: string };
    const r = ok(sceneSplit(s, { id: 's01', beforeSentence: 's01.2', planHash: plan.planHash }, v(s)));
    const [head, tail] = r.spec.scenes;
    expect(head!.voice!.en!.takes[0]).toMatchObject({ speechStartMs: 500, durMs: late - 200, marks: [{ sentence: 's01.1' }] });
    expect(tail!.voice).toBeUndefined();
    expect(audioTimeline(r.spec, 'en').tracks[0]!.clips[0]!.stale).toBe(true);
    expect(validate(r.spec).filter((p) => p.severity === 'error')).toEqual([]);
  });
});
