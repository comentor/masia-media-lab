import { describe, expect, it } from 'vitest';
import { validate, hasErrors, type FilmSpec, type ProblemKind } from '../src/index.ts';
import { edit, loadExample } from './helpers.ts';

const base = loadExample('lore-short');
const kinds = (spec: FilmSpec): ProblemKind[] => validate(spec).map((p) => p.kind);

describe('validate', () => {
  it('finds no errors in the shipped examples', () => {
    for (const name of ['lore-short', 'lore-12'] as const) {
      expect(validate(loadExample(name)).filter((p) => p.severity === 'error'), name).toEqual([]);
    }
  });

  const cases: [string, ProblemKind, (s: FilmSpec) => void][] = [
    ['duplicate scene id', 'duplicate-id', (s) => { s.scenes[1]!.id = s.scenes[0]!.id; }],
    ['duplicate layer id', 'duplicate-id', (s) => { s.scenes[0]!.layers[1]!.id = s.scenes[0]!.layers[0]!.id; }],
    ['duplicate sentence id', 'duplicate-id', (s) => { s.scenes[0]!.sentences[1]!.id = s.scenes[0]!.sentences[0]!.id; }],
    ['shelf id colliding with a layer', 'duplicate-id', (s) => { s.scenes[0]!.shelf.push({ id: s.scenes[0]!.layers[0]!.id, kind: 'image', src: 'x.jpg' }); }],
    ['overlapping cues', 'cue-overlap', (s) => { const [a, b] = s.scenes[0]!.sentences; b!.startMs = a!.endMs - 100; }],
    ['unsorted cues', 'cue-unsorted', (s) => { s.scenes[0]!.sentences.reverse(); }],
    ['sentence outside scene', 'sentence-outside-scene', (s) => { s.scenes[0]!.sentences[1]!.endMs = s.scenes[0]!.durMs + 1; }],
    ['sentence inverted', 'sentence-inverted', (s) => { s.scenes[0]!.sentences[0]!.endMs = s.scenes[0]!.sentences[0]!.startMs; }],
    ['camera keys unsorted', 'camera-unsorted', (s) => { s.scenes[0]!.camera.keys.reverse(); }],
    ['camera key at the same ms', 'camera-unsorted', (s) => { s.scenes[0]!.camera.keys[1]!.tMs = s.scenes[0]!.camera.keys[0]!.tMs; }],
    ['camera key beyond scene', 'camera-key-beyond-scene', (s) => { s.scenes[0]!.camera.keys[1]!.tMs = s.scenes[0]!.durMs + 5; }],
    ['camera zoom out of limits', 'camera-limits', (s) => { s.scenes[0]!.camera.keys[0]!.zoom = 50; }],
    ['layer beyond scene', 'layer-beyond-scene', (s) => { s.scenes[0]!.layers[0]!.endMs = s.scenes[0]!.durMs + 1; }],
    ['layer inverted', 'layer-inverted', (s) => { s.scenes[0]!.layers[0]!.startMs = s.scenes[0]!.layers[0]!.endMs; }],
    ['unknown generator', 'unknown-generator', (s) => { s.scenes[0]!.layers[0]!.generator = 'plasma'; }],
    ['generator param wrong type', 'generator-param', (s) => { s.scenes[0]!.layers[1]!.params!.count = 'many'; }],
    ['generator param out of range', 'generator-param', (s) => { s.scenes[0]!.layers[1]!.params!.count = 1e9; }],
    ['procedural layer without generator', 'layer-missing-field', (s) => { delete s.scenes[0]!.layers[0]!.generator; }],
    ['image layer without src', 'layer-missing-field', (s) => { s.scenes[0]!.layers[0] = { id: 'pic', kind: 'image', z: 0, opacity: 1, startMs: 0, endMs: 100 }; }],
    ['text in an unknown language', 'language-unknown', (s) => { s.scenes[0]!.sentences[0]!.text.xx = 'hi'; }],
    ['sentence lacking a film language', 'language-missing', (s) => { s.languages.push('de'); }],
    ['transition longer than the scene', 'transition-too-long', (s) => { s.scenes[1]!.transitionIn = { kind: 'crossfade', ms: s.scenes[1]!.durMs + 1 }; }],
    ['masia outside the scene', 'masia-outside-scene', (s) => { s.scenes[3]!.masia!.endMs = s.scenes[3]!.durMs + 10; }],
    ['masia seat out of range', 'masia-seat-range', (s) => { s.scenes[3]!.masia!.seat.x = 3; }],
    ['retime above the limit', 'retime-out-of-range', (s) => { s.scenes[0]!.layers.push({ id: 'v', kind: 'video', src: 'a.mp4', z: 0, opacity: 1, startMs: 0, endMs: 1000, video: { rate: 4 } }); }],
    ['overlapping retime segments', 'retime-segments', (s) => { s.scenes[0]!.layers.push({ id: 'v', kind: 'video', src: 'a.mp4', z: 0, opacity: 1, startMs: 0, endMs: 1000, video: { rate: 1, segments: [{ fromMs: 0, toMs: 600, rate: 1 }, { fromMs: 500, toMs: 900, rate: 1 }] } }); }],
    ['no picture', 'no-picture', (s) => { s.scenes[0]!.layers = s.scenes[0]!.layers.filter((l) => l.kind === 'text'); }],
    ['a placed generator', 'layer-place', (s) => { s.scenes[0]!.layers[0]!.place = { cx: 0.5, cy: 0.5, h: 0.3 }; }],
    ['place keys out of order', 'layer-place', (s) => { s.scenes[0]!.layers.push({ id: 'p', kind: 'image', src: 'a.webp', z: 0, opacity: 1, startMs: 0, endMs: 1000, placeKeys: [{ tMs: 500, cx: 0.5, cy: 0.5, h: 0.2 }, { tMs: 100, cx: 0.4, cy: 0.5, h: 0.2 }] }); }],
    ['only a parked picture', 'no-picture', (s) => { s.scenes[0]!.layers = s.scenes[0]!.layers.map((l) => ({ ...l, parked: true })); }],
    ['a keyed generator', 'layer-mask', (s) => { s.scenes[0]!.layers[0]!.key = 'luma'; }],
    ['a masked generator', 'layer-mask', (s) => { s.scenes[0]!.layers[0]!.mask = { circle: { cx: 0.5, cy: 0.5, r: 0.2 } }; }],
    ['a mask with both a picture and a disc', 'layer-mask', (s) => { s.scenes[0]!.layers.push({ id: 'm', kind: 'image', src: 'a.webp', z: 0, opacity: 1, startMs: 0, endMs: 1000, mask: { src: 'm.png', circle: { cx: 0.5, cy: 0.5, r: 0.2 } } }); }],
    ['a mask with neither', 'layer-mask', (s) => { s.scenes[0]!.layers.push({ id: 'm', kind: 'video', src: 'a.mp4', z: 0, opacity: 1, startMs: 0, endMs: 1000, mask: {} }); }],
    ['pause above the limit', 'value-range', (s) => { s.scenes[0]!.pauseMs = 60_000; }],
    ['everything parked', 'empty-film', (s) => { s.scenes.forEach((x) => { x.parked = true; }); }],
  ];

  it.each(cases)('catches: %s', (_name, kind, mutate) => {
    expect(kinds(edit(base, mutate))).toContain(kind);
  });

  it('warns (does not fail) about a video that ends early with nothing under it', () => {
    const spec = edit(base, (s) => {
      s.scenes[0]!.layers = [{ id: 'v', kind: 'video', src: 'a.mp4', z: 0, opacity: 1, startMs: 0, endMs: 4000, video: { rate: 1, segments: [{ fromMs: 0, toMs: 1000, rate: 1 }] } }];
    });
    const p = validate(spec).find((x) => x.kind === 'video-ends-early');
    expect(p?.severity).toBe('warning');
    expect(hasErrors(validate(spec))).toBe(false);
  });

  it('gives every problem a path and a scene or layer address', () => {
    const spec = edit(base, (s) => { s.scenes[2]!.layers[0]!.endMs = s.scenes[2]!.durMs + 9; });
    const p = validate(spec).find((x) => x.kind === 'layer-beyond-scene')!;
    expect(p).toMatchObject({ path: 'scenes[2].layers[0].endMs', sceneId: 's03', layerId: 'sky' });
  });
});
