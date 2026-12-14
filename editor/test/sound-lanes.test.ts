import { describe, expect, it } from 'vitest';
import { audioTimeline, sceneSpans, type FilmSpec } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import { AUDIO_TRACKS } from '@masia-media-lab/spec';
import { audible, clipLabel, emptyLane, envelopeIn, laneClips, monitorDefault, monitorTimeline, parseMonitor, sceneTakeLangs, sentenceAt, setTrack, waveColumns } from '../app/sound-lanes';

const lore = (): FilmSpec => structuredClone(lore12) as FilmSpec;

describe('the monitor the preview listens through', () => {
  it('mutes a track, solos one, and adds a track level to its clips', () => {
    const tl = audioTimeline({ ...lore(), bed: { src: 'bed.mp3', gainDb: -12, fadeInMs: 0, fadeOutMs: 0 } }, 'en');
    let mon = monitorDefault();
    expect(monitorTimeline(tl, mon)).toEqual(tl);

    mon = setTrack(mon, 'footage', { mute: true });
    const muted = monitorTimeline(tl, mon);
    // the film's three published sound effects; its 13 clips and Masia's six windows onto the cut have no sound of their own, so they
    // come muted, and muting the track drops them
    expect(tl.tracks.map((t) => [t.kind, t.clips.length])).toEqual([['voice', 12], ['sfx', 3], ['footage', 19], ['bed', 1]]);
    expect(tl.tracks.find((t) => t.kind === 'footage')!.clips.every((c) => c.muted)).toBe(true);
    expect(muted.tracks.map((t) => [t.kind, t.clips.length])).toEqual([['voice', 12], ['sfx', 3], ['footage', 0], ['bed', 1]]);

    mon = setTrack(mon, 'voice', { solo: true, db: -6 });
    expect(audible(mon, 'voice')).toBe(true);
    expect(audible(mon, 'sfx')).toBe(false);
    const solo = monitorTimeline(tl, mon);
    expect(solo.tracks.find((t) => t.kind === 'voice')!.clips.map((c) => c.gainDb)).toEqual(tl.tracks.find((t) => t.kind === 'voice')!.clips.map((c) => c.gainDb - 6));
    // a soloed track sounds even when it is muted too; the film is the same
    expect(audible(setTrack(mon, 'voice', { mute: true }), 'voice')).toBe(true);
    expect(tl.tracks[0]!.clips[0]!.gainDb).toBe(0);
  });

  it('reads back what the browser kept, and nothing it cannot read', () => {
    const mon = setTrack(setTrack(monitorDefault(), 'bed', { db: -99 }), 'sfx', { mute: true });
    expect(mon.bed.db).toBe(-60);
    expect(parseMonitor(JSON.stringify(mon))).toEqual(mon);
    expect(parseMonitor('{"voice":{"db":"loud","solo":1}}')).toEqual(monitorDefault());
    expect(parseMonitor('not json')).toEqual(monitorDefault());
    expect(parseMonitor(null)).toEqual(monitorDefault());
  });
});

describe('a scene\'s sound lanes', () => {
  it('puts a whole-scene take on the voice lane in scene time, with its sentences', () => {
    const spec = lore();
    const tl = audioTimeline(spec, 'en');
    const span = sceneSpans(spec).find((s) => s.sceneId === 's04')!;
    const scene = spec.scenes.find((s) => s.id === 's04')!;
    const voice = laneClips(tl.tracks[0]!.clips, 's04', span.startMs, scene.durMs);
    expect(voice).toHaveLength(1);
    const [lc] = voice;
    expect(lc!.clip.scope).toBe('scene');
    expect(lc!.fromMs).toBe(scene.voice!['en']!.takes[0]!.atMs);
    expect(lc!.fileFromMs).toBe(scene.voice!['en']!.takes[0]!.speechStartMs);
    expect(lc!.marks.map((m) => m.sentenceId)).toEqual(scene.sentences.map((s) => s.id));
    expect(lc!.cutStart).toBe(false);
    // a click on the clip means the sentence under it
    const second = lc!.marks[1]!;
    expect(sentenceAt(lc!, (second.startMs + second.endMs) / 2)).toBe(second.sentenceId);
    expect(clipLabel(lc!.clip)).toBe('en take w1 · whole scene');
    // the other scenes' takes are not on this scene's lane
    expect(laneClips(tl.tracks[0]!.clips, 's04', 0, 1e9)).toHaveLength(1);
  });

  it('cuts a clip at the scene\'s edges and draws the bed\'s duck over the scene', () => {
    const spec: FilmSpec = { ...lore(), bed: { src: 'media/bed.mp3', gainDb: -12, fadeInMs: 1000, fadeOutMs: 0, duck: { depthDb: 12, attackMs: 200, releaseMs: 400 } } };
    const tl = audioTimeline(spec, 'en');
    const bed = tl.tracks[3]!.clips;
    expect(bed).toHaveLength(1);
    expect(clipLabel(bed[0]!)).toBe('bed.mp3');
    const span = sceneSpans(spec)[1]!;
    const scene = spec.scenes[1]!;
    const [lc] = laneClips(bed, scene.id, span.startMs, scene.durMs);
    expect(lc).toMatchObject({ fromMs: 0, toMs: scene.durMs, fileFromMs: span.startMs, fileToMs: span.startMs + scene.durMs, cutStart: true, cutEnd: true });
    // over the second scene the bed is down under its take, up before and after it
    const env = envelopeIn(bed[0]!.envelope, span.startMs, scene.durMs);
    expect(env[0]!.tMs).toBe(0);
    expect(env[env.length - 1]!.tMs).toBe(scene.durMs);
    expect(Math.min(...env.map((p) => p.gain))).toBeCloseTo(10 ** (-12 / 20), 3);
    // a duck that starts and ends inside the scene, in scene time
    const ducked = [{ tMs: 0, gain: 1 }, { tMs: 4800, gain: 1 }, { tMs: 5000, gain: 0.25 }, { tMs: 6000, gain: 0.25 }, { tMs: 6400, gain: 1 }];
    expect(envelopeIn(ducked, 4000, 4000)).toEqual([{ tMs: 0, gain: 1 }, { tMs: 800, gain: 1 }, { tMs: 1000, gain: 0.25 }, { tMs: 2000, gain: 0.25 }, { tMs: 2400, gain: 1 }, { tMs: 4000, gain: 1 }]);
    expect(envelopeIn(undefined, 0, 4000)).toEqual([{ tMs: 0, gain: 1 }, { tMs: 4000, gain: 1 }]);
  });

  it('draws a waveform from the peaks of the part of the file it shows', () => {
    const peaks = { perSecond: 10, min: [-127, -64, 0, -10, 0, 0, 0, 0, 0, -127], max: [127, 64, 0, 10, 0, 0, 0, 0, 0, 127] };
    expect(waveColumns(peaks, 0, 400, 2)).toEqual([[-1, 1], [-10 / 127, 10 / 127]]);
    expect(waveColumns(peaks, 500, 1000, 1)).toEqual([[-1, 1]]);
    // past the end of the file: silence
    expect(waveColumns(peaks, 2000, 2200, 2)).toEqual([[0, 0], [0, 0]]);
    expect(waveColumns(peaks, 0, 0, 4)).toEqual([]);
  });
});

describe('what an empty lane says', () => {
  it('says it in words, the tool that fills it only as a hint', () => {
    for (const kind of AUDIO_TRACKS) {
      const e = emptyLane(kind, 'en', []);
      expect(e.text, kind).not.toMatch(/studio_|_/);
      expect(e.text, kind).toMatch(/^No /);
      expect(e.hint, kind).toMatch(/studio_[a-z_]+/);
    }
    expect(emptyLane('sfx', 'en', []).text).toMatch(/add one from the prompt/);
    expect(emptyLane('bed', 'en', []).text).toMatch(/set one from the prompt/);
  });

  it('names the language a scene has no take in, and the ones it has', () => {
    const scene = lore().scenes.find((s) => s.id === 's04')!;
    expect(sceneTakeLangs(scene)).toEqual(['en', 'uk']);
    // German is picked: the voice lane stays, and says there is no German take, not just "No take"
    const tl = audioTimeline(lore(), 'de');
    const span = sceneSpans(lore()).find((s) => s.sceneId === 's04')!;
    expect(laneClips(tl.tracks.find((t) => t.kind === 'voice')!.clips, 's04', span.startMs, scene.durMs)).toEqual([]);
    const de = emptyLane('voice', 'de', sceneTakeLangs(scene));
    expect(de.text).toMatch(/No German take in this scene/);
    expect(de.text).toMatch(/English and Ukrainian/);
    // a scene with no take at all
    expect(emptyLane('voice', 'en', []).text).toMatch(/No voice take in this scene yet/);
  });
});
