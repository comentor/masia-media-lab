/**
 * The preview's picture quality: which published rung of the cut the page draws for a screen and a network, and what it changes
 * (the page's copy of the film, never the film file; the sound stays on the smallest file).
 */
import { describe, expect, it } from 'vitest';
import type { FilmSpec } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import {
  CUT_LAYER_ID,
  DEFAULT_RUNG,
  FOOTAGE_RUNGS,
  RUNG_INFO,
  atRung,
  cutUrl,
  footageFilm,
  isPictureQuality,
  namesCut,
  pictureRung,
  playsCut,
  rungFor,
  rungOfUrl,
  sceneShowsCut,
  soundSource,
  withRung,
} from '../src/footage';
import { soundUrl } from '../app/model';
import { syntheticCue } from './helpers';

function footage(): FilmSpec {
  const stills = structuredClone(lore12) as FilmSpec;
  const made = footageFilm(stills, syntheticCue(stills));
  if (!made.ok) throw new Error(made.reason);
  return made.spec;
}

describe('the published rungs', () => {
  it('are 540p, 720p and 1080p, smallest first, and the film file names the smallest', () => {
    expect(FOOTAGE_RUNGS.map((r) => RUNG_INFO[r].height)).toEqual([540, 720, 1080]);
    expect(DEFAULT_RUNG).toBe('540p');
    expect(cutUrl('1080p')).toBe('https://media.masia.to/landing-video/story/cut-en.2026-11-21c.1080p.mp4');
  });

  it('tells a URL of the cut from any other source, and moves only the cut to another rung', () => {
    expect(rungOfUrl(cutUrl('720p'))).toBe('720p');
    expect(rungOfUrl('clips/own.mp4')).toBeNull();
    expect(rungOfUrl(`${cutUrl('540p')}?t=1`)).toBeNull();
    expect(atRung(cutUrl('540p'), '1080p')).toBe(cutUrl('1080p'));
    expect(atRung('clips/own.mp4', '1080p')).toBe('clips/own.mp4');
    expect(soundSource(cutUrl('1080p'))).toBe(cutUrl('540p'));
    expect(soundSource('clips/own.mp4')).toBe('clips/own.mp4');
    // what the preview's sound plays: the smallest file of the cut, and a film's own clip from the server
    expect(soundUrl(cutUrl('1080p'))).toBe(cutUrl('540p'));
    expect(soundUrl('clips/own clip.mp4')).toBe('/media/clips/own%20clip.mp4');
  });
});

describe('the rung the page draws', () => {
  it('follows the picture on the screen: the smallest rung at least as tall, the tallest past 1080', () => {
    expect(pictureRung({ pixelHeight: 405 })).toBe('540p'); // a 720 px wide stage at DPR 1
    expect(pictureRung({ pixelHeight: 540 })).toBe('540p');
    expect(pictureRung({ pixelHeight: 541 })).toBe('720p');
    expect(pictureRung({ pixelHeight: 450 * 1.5 })).toBe('720p');
    expect(pictureRung({ pixelHeight: 450 * 2 })).toBe('1080p'); // the same stage on a Retina screen
    expect(pictureRung({ pixelHeight: 2160 })).toBe('1080p');
  });

  it('stays within what the downlink carries, the sound beside the picture', () => {
    // 1080p is 7.0 Mb/s of picture and 1.9 of sound from the 540p file: 8.85 in all; 720p with sound is 5.83
    expect(pictureRung({ pixelHeight: 1000, downlinkMbps: 10 })).toBe('1080p');
    expect(pictureRung({ pixelHeight: 1000, downlinkMbps: 8.5 })).toBe('720p');
    expect(pictureRung({ pixelHeight: 1000, downlinkMbps: 5.5 })).toBe('540p');
    expect(pictureRung({ pixelHeight: 1000, downlinkMbps: 0.4 })).toBe('540p');
    expect(pictureRung({ pixelHeight: 600, downlinkMbps: 10 })).toBe('720p');
  });

  it('keeps to 540p when the person saves data or the network is 3G or slower', () => {
    expect(pictureRung({ pixelHeight: 1000, downlinkMbps: 10, saveData: true })).toBe('540p');
    for (const effectiveType of ['slow-2g', '2g', '3g']) expect(pictureRung({ pixelHeight: 1000, effectiveType })).toBe('540p');
    expect(pictureRung({ pixelHeight: 1000, effectiveType: '4g' })).toBe('1080p');
  });

  it('is the one picked by hand when it is not auto', () => {
    expect(rungFor('540p', { pixelHeight: 2000 })).toBe('540p');
    expect(rungFor('1080p', { pixelHeight: 300, saveData: true })).toBe('1080p');
    expect(rungFor('auto', { pixelHeight: 700 })).toBe('720p');
    expect(['auto', '540p', '720p', '1080p'].every(isPictureQuality)).toBe(true);
    expect([undefined, null, '', '2160p', 'Auto'].some(isPictureQuality)).toBe(false);
  });
});

describe("the page's copy of the film at a rung", () => {
  it('moves every cut layer to the rung and leaves the film file, other sources and the sound alone', () => {
    const film = footage();
    const before = JSON.stringify(film);
    const at = withRung(film, '1080p');
    expect(JSON.stringify(film)).toBe(before);
    for (const scene of at.scenes) expect(scene.layers.find((l) => l.id === CUT_LAYER_ID)?.src).toBe(cutUrl('1080p'));
    // Masia's windows onto the cut move with it
    const windows = (f: FilmSpec): string[] => f.scenes.flatMap((s) => s.layers.filter((l) => l.kind === 'video' && l.mask?.circle).map((l) => l.src!));
    expect(windows(film).length).toBe(6);
    expect(windows(film).every((src) => src === cutUrl(DEFAULT_RUNG))).toBe(true);
    expect(windows(at).every((src) => src === cutUrl('1080p'))).toBe(true);
    // the scenes' own published clips are one file each: no rung of theirs to move to
    const own = (f: FilmSpec): string[] => f.scenes.flatMap((s) => s.layers.filter((l) => l.kind === 'video' && l.id !== CUT_LAYER_ID && !l.mask?.circle).map((l) => l.src!));
    expect(own(film).length).toBeGreaterThan(0);
    expect(own(at)).toEqual(own(film));
    expect(own(film).every((src) => rungOfUrl(src) === null)).toBe(true);
    expect(at.scenes.map((s) => s.layers.map((l) => l.id))).toEqual(film.scenes.map((s) => s.layers.map((l) => l.id)));
    expect(withRung(at, '540p')).toEqual(film);
    // the rung the film already names: the same object, no new player for nothing
    expect(withRung(film, '540p')).toBe(film);
  });
});

describe('what the quality setting applies to', () => {
  it('is the cut only where it is on the screen: parked under the published layers, it has nothing to pick', () => {
    const film = footage();
    // the lore film as the editor opens it: every scene draws its own published layers, the cut parked on top of each
    expect(film.scenes.every((s) => s.layers.find((l) => l.id === CUT_LAYER_ID)?.parked === true)).toBe(true);
    expect(film.scenes.some(sceneShowsCut)).toBe(false);
    expect(playsCut(film)).toBe(false);
    expect(namesCut(film)).toBe(true);
    // the film without the footage has no cut as footage at all (Masia's windows onto it leave nothing to pick): no control
    expect((lore12 as FilmSpec).scenes.some((s) => s.layers.some((l) => l.id === 'masia' && l.src === cutUrl(DEFAULT_RUNG)))).toBe(true);
    expect(namesCut(structuredClone(lore12) as FilmSpec)).toBe(false);
    expect(playsCut(structuredClone(lore12) as FilmSpec)).toBe(false);

    // Turn on the cut of one scene (what the inspector's button writes): the setting picks its rung there, and only there
    const on = structuredClone(film);
    const s04 = on.scenes.find((s) => s.id === 's04')!;
    delete s04.layers.find((l) => l.id === CUT_LAYER_ID)!.parked;
    expect(on.scenes.filter(sceneShowsCut).map((s) => s.id)).toEqual(['s04']);
    expect(playsCut(on)).toBe(true);

    // a parked scene, or a cut hidden from the preview, is not on the screen
    expect(sceneShowsCut({ ...s04, parked: true })).toBe(false);
    expect(playsCut({ ...on, scenes: on.scenes.map((s) => ({ ...s, layers: s.layers.filter((l) => l.id !== CUT_LAYER_ID) })) })).toBe(false);
  });
});
