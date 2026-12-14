import { describe, expect, it } from 'vitest';
import {
  activeLayers,
  activeSentence,
  artifactGeneratorsOf,
  artifactLayersOf,
  artifactUsersOf,
  basenameOf,
  bytesText,
  cameraKeyAt,
  captionFallback,
  clock,
  filmValueOf,
  framesUnder,
  isPictureSrc,
  layerWhat,
  mediaUrl,
  momentAt,
  moveId,
  narrationHeader,
  neuralPair,
  neuralRunPassed,
  newCameraKey,
  paramChanged,
  paramChangesSince,
  paramPatch,
  paramValueOf,
  resetPatch,
  pickLang,
  sceneThumb,
  secText,
  seconds,
  shortModels,
  stageLabel,
  startOf,
  timecode,
  topFirst,
} from '../app/model';
import type { FilmSpec, NeuralRun } from '@masia-media-lab/spec';
import lore12 from '@masia-media-lab/spec/examples/lore-12.json';
import type { LogEntry } from '@masia-media-lab/studio-tools';
import { IDLE_RUN, reduceRun, type RunView } from '../app/run-view';
import type { RunEvent } from '../src/llm/loop';
import { film, seedSpan } from './helpers';

describe('page model helpers', () => {
  it('formats time', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(75_900)).toBe('1:15');
    expect(seconds(1500)).toBe('1.5 s');
  });

  it('moves one id without touching the input', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(moveId(ids, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveId(ids, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveId(ids, 9, 0)).toEqual(ids);
    expect(ids).toEqual(['a', 'b', 'c', 'd']);
  });

  it('finds the scene and local time at a film time, and the scene start', () => {
    const spec = film();
    expect(momentAt(spec, 0)?.scene.id).toBe('s01');
    const m = momentAt(spec, seedSpan('s02').startMs + 500);
    expect(m?.scene.id).toBe('s02');
    expect(m?.localMs).toBe(500);
    expect(momentAt(spec, 99_999_999)).toBeNull();
    expect(startOf(spec, 's03')).toBe(seedSpan('s03').startMs);
  });

  it('a parked scene has no start and is skipped by film time', () => {
    const spec = film();
    spec.scenes[1]!.parked = true;
    expect(startOf(spec, 's02')).toBeNull();
    expect(momentAt(spec, seedSpan('s02').startMs + 100)?.scene.id).toBe('s03');
  });

  it('picks what is on screen at a scene time', () => {
    const scene = film().scenes[0]!;
    const title = scene.layers.find((l) => l.id === 'title')!;
    expect(activeLayers(scene, title.startMs - 100).map((l) => l.id)).not.toContain('title');
    expect(activeLayers(scene, title.startMs + 100).map((l) => l.id)).toContain('title');
    // a parked layer is kept, not drawn: not on screen
    const parked = { ...scene, layers: scene.layers.map((l) => (l.id === 'title' ? { ...l, parked: true as const } : l)) };
    expect(activeLayers(parked, title.startMs + 100).map((l) => l.id)).not.toContain('title');
    const [first, second] = scene.sentences as [(typeof scene.sentences)[number], (typeof scene.sentences)[number]];
    expect(activeSentence(scene, first.startMs + 100)?.id).toBe(first.id);
    expect(activeSentence(scene, Math.round((first.endMs + second.startMs) / 2))).toBeUndefined();
  });

  it('picks a language and a base name', () => {
    expect(pickLang({ en: 'Hi', de: 'Hallo' }, ['de', 'en'])).toBe('Hallo');
    expect(pickLang({ de: 'Hallo' }, ['en'])).toBe('Hallo');
    expect(basenameOf('media/stills\\cat.png')).toBe('cat.png');
    expect(basenameOf(undefined)).toBe('');
  });
});

describe('run view reducer', () => {
  const fold = (events: RunEvent[]): RunView => events.reduce(reduceRun, IDLE_RUN);

  it('folds a run into steps: text grows, a tool call resolves to ok or refused', () => {
    const view = fold([
      { type: 'start', runId: 'r', prompt: 'p', model: 'm' },
      { type: 'text', runId: 'r', delta: 'Hel' },
      { type: 'text', runId: 'r', delta: 'lo' },
      { type: 'tool_call', runId: 'r', id: 't1', name: 'studio_scenes_get', input: {} },
      { type: 'tool_result', runId: 'r', id: 't1', name: 'studio_scenes_get', ok: true, message: '4 scenes', entryId: 'e1' },
      { type: 'tool_call', runId: 'r', id: 't2', name: 'studio_scene_set', input: {} },
      { type: 'tool_result', runId: 'r', id: 't2', name: 'studio_scene_set', ok: false, message: 'refused', entryId: 'e2' },
    ]);
    expect(view.active).toBe(true);
    expect(view.steps).toEqual([
      { kind: 'text', text: 'Hello' },
      { kind: 'tool', id: 't1', name: 'studio_scenes_get', input: {}, status: 'ok', message: '4 scenes' },
      { kind: 'tool', id: 't2', name: 'studio_scene_set', input: {}, status: 'refused', message: 'refused' },
    ]);
  });

  it('ends on done and keeps an error', () => {
    const view = fold([
      { type: 'start', runId: 'r', prompt: 'p', model: 'm' },
      { type: 'error', runId: 'r', message: 'boom' },
      { type: 'done', runId: 'r', stopReason: 'error', turns: 0, usage: { input: 0, output: 0 } },
    ]);
    expect(view).toMatchObject({ active: false, error: 'boom', stopReason: 'error' });
  });

  it('a new start clears the old run', () => {
    const view = fold([
      { type: 'start', runId: 'a', prompt: 'one', model: 'm' },
      { type: 'text', runId: 'a', delta: 'x' },
      { type: 'start', runId: 'b', prompt: 'two', model: 'm' },
    ]);
    expect(view).toMatchObject({ runId: 'b', prompt: 'two', steps: [] });
  });
});

describe('inspector helpers', () => {
  it('adds a camera key in the longest stretch without one, framed as the camera is there now', () => {
    const scene = film().scenes[0]!; // keys at 0 (zoom 1) and 6700 (zoom 1.18)
    const k = newCameraKey(scene);
    expect(k.tMs).toBe(3_350);
    expect(k.zoom).toBeGreaterThan(1);
    expect(k.zoom).toBeLessThan(1.18);
    expect(newCameraKey({ ...scene, camera: { keys: [] } })).toEqual({ tMs: 0, x: 0, y: 0, zoom: 1 });
  });

  it('lists who uses an artifact: a param that names it, an engine default, a neural pass', () => {
    const scene = film().scenes[0]!;
    const withUse = {
      ...scene,
      layers: [...scene.layers, { id: 'ball', kind: 'procedural' as const, generator: 'sphere', params: { skin: 'sea' }, startMs: 0, endMs: 1_000, z: 0, opacity: 1 }],
      neural: [{ id: 'n1', adapter: 'a', controlPack: 'globe', runs: [] }],
    };
    const engines = { sphere: { properties: { model: { artifact: ['model'], default: 'globe' }, skin: { artifact: true as const, default: '' } } } };
    expect(artifactUsersOf(withUse, 'sea', engines)).toEqual(['ball (skin)']);
    expect(artifactUsersOf(withUse, 'globe', engines)).toEqual(['ball (model by default)', 'neural n1']);
    expect(artifactUsersOf(withUse, 'none', engines)).toEqual([]);
  });

  it('lists the users the film knows of too: the engine layer, the take that plays, the keyframes, the bed', () => {
    const spec = structuredClone(lore12) as FilmSpec;
    const s12 = spec.scenes.find((s) => s.id === 's12')!;
    expect(artifactUsersOf(s12, 'city-engine', {}, spec)).toEqual(['city (its engine)']);
    expect(artifactUsersOf(s12, 'city-flight', {}, spec)).toEqual(['city (its engine)']);
    expect(artifactUsersOf(s12, 'vo.s12.en.w1', {}, spec)).toEqual(['English take w1 (whole scene)']);
    expect(artifactUsersOf(s12, 'whole-city', {}, spec)).toEqual([]);
    const s08 = spec.scenes.find((s) => s.id === 's08')!;
    expect(artifactUsersOf(s08, 'wheel', {}, spec)).toEqual(['pickup (its engine)']);
    s12.keyframes = { controlPack: 'control-pack', model: 'm', prompt: 'p', keyframes: [], segments: [] };
    spec.bed = { src: s12.artifacts!.find((a) => a.id === 'vo.s12.uk.w1')!.src, gainDb: -12, fadeInMs: 0, fadeOutMs: 0 };
    expect(artifactUsersOf(s12, 'control-pack', {}, spec)).toEqual(['keyframes (control pack)']);
    expect(artifactUsersOf(s12, 'vo.s12.uk.w1', {}, spec)).toEqual(['Ukrainian take w1 (whole scene)', "the film's music bed"]);
  });

  it('names the layer that draws a published file, and the layers a click on an artifact selects: the playing ones first', () => {
    const spec = structuredClone(lore12) as FilmSpec;
    const s07 = spec.scenes.find((s) => s.id === 's07')!;
    const clip = s07.layers.find((l) => l.kind === 'video' && !l.parked)!;
    const art = s07.artifacts!.find((a) => a.src === clip.src)!;
    expect(artifactUsersOf(s07, art.id, {}, spec)).toEqual([`${clip.id} (draws it)`]);
    expect(artifactLayersOf(s07, art.id, {})).toEqual([clip.id]);
    // the still is drawn by a parked layer: still selectable
    expect(artifactLayersOf(s07, 'film-still', {})).toEqual(['still']);
    // an engine file selects the parked engine layer, and opens that engine's viewer
    expect(artifactLayersOf(s07, 'island-engine', {})).toEqual(['island']);
    expect(artifactGeneratorsOf(s07, 'island-engine', {})).toEqual(['island']);
    expect(artifactGeneratorsOf(s07, art.id, {})).toEqual([]);
    expect(artifactLayersOf(s07, 'terrain-map', {})).toEqual([]);
  });

  it('lists the engine layer for a file its engine says it reads by itself, from the engine schema the server sent', () => {
    const spec = structuredClone(lore12) as FilmSpec;
    const s11 = spec.scenes.find((s) => s.id === 's11')!;
    expect(artifactUsersOf(s11, 'glyph-atlas', {}, spec)).toEqual([]);
    const engines = { papyrus: { properties: {}, reads: ['glyphs', 'glyph-atlas', 'texts'] } };
    expect(artifactUsersOf(s11, 'glyph-atlas', engines, spec)).toEqual(['papyrus (its engine reads it)']);
    expect(artifactUsersOf(s11, 'texts', engines, spec)).toEqual(['papyrus (its engine reads it)']);
    expect(artifactUsersOf(s11, 'source-video', engines, spec)).toEqual([]);
    // a param that names it already lists the layer: once, by the param
    const withParam = { papyrus: { properties: { glyphs: { artifact: true as const, default: 'glyphs' } }, reads: ['glyphs'] } };
    expect(artifactUsersOf(s11, 'glyphs', withParam, spec)).toEqual(['papyrus (glyphs by default)']);
  });

  it('resets a param to the value of the film the draft was opened from, else to the engine default, and says which', () => {
    // s04 of the 12-scene film: the film sets releaseM to 45; the sphere engine's default is 33.8
    const schema = { default: 33.8 };
    const base = { openS: 0.3, releaseM: 45 };
    expect(filmValueOf('releaseM', schema, base)).toEqual({ value: 45, from: 'film' });
    expect(resetPatch('releaseM', base)).toEqual({ releaseM: 45 });
    // a param the film does not set goes back to the engine default
    expect(filmValueOf('hatch', { default: 0 }, base)).toEqual({ value: 0, from: 'engine' });
    expect(resetPatch('hatch', base)).toEqual({ hatch: null });
    // no film known (a layer added since): the engine default
    expect(filmValueOf('releaseM', schema, undefined)).toEqual({ value: 33.8, from: 'engine' });
    expect(resetPatch('releaseM', undefined)).toEqual({ releaseM: null });
    // changed = not what the film has: the film's own 45 is not a change, 50 is, and so is a param the film leaves to the engine
    expect(paramChanged(45, 'releaseM', schema, base)).toBe(false);
    expect(paramChanged(50, 'releaseM', schema, base)).toBe(true);
    expect(paramChanged(undefined, 'releaseM', schema, base)).toBe(true);
    expect(paramChanged(undefined, 'hatch', { default: 0 }, base)).toBe(false);
    expect(paramChanged(2, 'hatch', { default: 0 }, base)).toBe(true);
    expect(paramChanged(45, 'releaseM', schema, undefined)).toBe(true);
  });

  it('resolves media, sizes and the value a param field shows', () => {
    expect(mediaUrl('media/a b.webp')).toBe('/media/media/a%20b.webp');
    expect(mediaUrl('https://example.org/x.jpg')).toBe('https://example.org/x.jpg');
    expect(bytesText(48_000)).toBe('47 KiB');
    expect(bytesText(3 * 1024 * 1024)).toBe('3.0 MiB');
    expect(isPictureSrc({ kind: 'texture', src: 'sea.webp' })).toBe(true);
    expect(isPictureSrc({ kind: 'model', src: 'globe.glb' })).toBe(false);
    expect(paramValueOf(undefined, { default: 4 })).toBe(4);
    expect(paramValueOf(false, { default: true })).toBe(false);
  });

  it("writes a param by hand with what its engine says a hand edit also sets, and a reset alone", () => {
    const open = { default: 0, alsoSet: { openAtS: -1 } };
    expect(paramPatch('open', 0.4, open)).toEqual({ openAtS: -1, open: 0.4 });
    expect(paramPatch('open', null, open)).toEqual({ open: null });
    const camAz = { default: 28, unit: '°' };
    expect(paramPatch('camAz', 12, camAz)).toEqual({ camAz: 12 });
    expect(paramPatch('camAz', 12, undefined)).toEqual({ camAz: 12 });
    // the param itself always wins, and only flat values ride along
    expect(paramPatch('open', 1, { alsoSet: { open: 0, openAtS: -1, bad: { x: 1 } } as unknown as Record<string, number> })).toEqual({ openAtS: -1, open: 1 });
  });
});

describe('studio shell helpers', () => {
  const base = { startMs: 0, endMs: 1_000, opacity: 1 };
  const engine = { ...base, id: 'sky', kind: 'procedural' as const, generator: 'stars', z: 0 };
  const still = { ...base, id: 'still', kind: 'image' as const, src: 'media/shots/a.webp', z: 2 };
  const cut = { ...base, id: 'cut', kind: 'video' as const, src: 'media/cut.mp4', z: 2 };
  const words = { ...base, id: 'words', kind: 'text' as const, text: { value: { en: 'Hello' }, style: 'title' as const }, z: 1 };

  it('writes time codes and seconds the way the transport and the fields show them', () => {
    expect(timecode(0)).toBe('00:00.00');
    expect(timecode(67_400)).toBe('01:07.40');
    expect(timecode(-5)).toBe('00:00.00');
    expect(secText(19_280)).toBe('19.28');
    expect(secText(5_000)).toBe('5');
  });

  it('names a layer in a few words and reads a stack top first', () => {
    expect(layerWhat(engine)).toBe('Engine · stars');
    expect(layerWhat(still)).toBe('Picture · a.webp');
    expect(layerWhat(cut)).toBe('Video · cut.mp4');
    expect(layerWhat(words)).toBe('Text · “Hello”');
    // the highest z first; among equal z, the one drawn last (later in the list) first
    expect(topFirst([engine, still, words, cut]).map((l) => l.id)).toEqual(['cut', 'still', 'words', 'sky']);
  });

  it('picks a still for the scene list, and a camera key at the playhead only where there is none', () => {
    const scene = film().scenes[0]!; // keys at 0 and 6700
    expect(sceneThumb({ ...scene, layers: [engine, cut, still], shelf: [] })).toBe('media/shots/a.webp');
    expect(sceneThumb({ ...scene, layers: [engine], shelf: [{ id: 'old', kind: 'image', src: 'media/old.jpg' }] })).toBe('media/old.jpg');
    expect(sceneThumb({ ...scene, layers: [engine], shelf: [] })).toBeNull();
    expect(cameraKeyAt(scene, 0)).toBeNull();
    const mid = cameraKeyAt(scene, 3_350.4)!;
    expect(mid.tMs).toBe(3_350);
    expect(mid.zoom).toBeGreaterThan(1);
    expect(mid.zoom).toBeLessThan(1.18);
  });
});

describe('neural pass helpers', () => {
  const shape = (failed: number, worst: number, relative: number | null = null) => ({
    status: (relative ?? failed) === 0 ? ('PASS' as const) : ('FAIL' as const),
    frames: 81,
    bar: 0.65,
    ownMargin: relative === null ? null : 0.1,
    failedFrames: failed,
    failedFramesRelative: relative,
    worstCorrelation: worst,
    worstFrame: 40,
    medianCorrelation: 0.8,
    reads: 'depth+masks' as const,
  });
  const run = (id: string, model: string, seed: number, control: string | undefined, failed: number, worst: number): NeuralRun => ({
    id,
    model,
    seed,
    video: `runs/${id}.mp4`,
    ...(control !== undefined ? { control } : {}),
    gates: { shape: shape(failed, worst) },
  });

  it('counts the frames under their own bar when the run read it, and passes a run on shape and flicker, never on the sky', () => {
    expect(framesUnder({ gates: { shape: shape(5, 0.6) } })).toBe(5);
    expect(framesUnder({ gates: { shape: shape(5, 0.6, 0) } })).toBe(0);
    expect(neuralRunPassed({ gates: { shape: shape(0, 0.7) } })).toBe(true);
    expect(neuralRunPassed({ gates: { shape: shape(3, 0.6) } })).toBe(false);
    const flicker = (status: 'PASS' | 'FAIL' | 'SKIP') => ({ status, windows: 4, flickeringWindows: status === 'FAIL' ? 1 : 0, strongestLevels: 1.2, pops: 0 });
    expect(neuralRunPassed({ gates: { shape: shape(0, 0.7), flicker: flicker('FAIL') } })).toBe(false);
    expect(neuralRunPassed({ gates: { shape: shape(0, 0.7), flicker: flicker('SKIP') } })).toBe(true);
    const sky = { framesRead: 81, medianShare: 0.9, worstShare: 1, worstFrame: 3, framesOver: 81 };
    expect(neuralRunPassed({ gates: { shape: shape(0, 0.7), sky } })).toBe(true);
  });

  it('pairs a steered run with the run made without control, the same model and seed first', () => {
    const big = 'wan-fun-control-14b';
    const small = 'wan-fun-control-5b';
    const runs = [run('r1', small, 1, 'edges', 2, 0.6), run('r2', big, 2, 'edges', 0, 0.7), run('r3', big, 1, 'depth', 4, 0.6), run('r4', big, 1, 'none', 30, 0.4), run('r5', big, 2, undefined, 1, 0.6)];
    // r2 is the best steered run, but r3 is the one with r4's model and seed.
    expect(neuralPair(runs)).toEqual({ steered: runs[2], bare: runs[3], same: true });
    // Without a twin, the best of each, said to differ.
    expect(neuralPair([runs[0]!, runs[1]!, run('r6', big, 9, 'none', 12, 0.5)])).toMatchObject({ steered: { id: 'r2' }, bare: { id: 'r6' }, same: false });
    // A run that does not say what steered it is no side of a pair; one kind alone is no pair.
    expect(neuralPair([runs[4]!, runs[3]!])).toBeNull();
    expect(neuralPair([runs[0]!, runs[1]!])).toBeNull();
    expect(neuralPair([])).toBeNull();
  });

  it('cuts model names to what tells them apart', () => {
    expect([...shortModels(['wan2.2-fun-control-14b', 'wan2.2-fun-control-5b', 'wan2.2-fun-control-14b'])]).toEqual([
      ['wan2.2-fun-control-14b', '14b'],
      ['wan2.2-fun-control-5b', '5b'],
    ]);
    expect([...shortModels(['fake', 'fake'])]).toEqual([['fake', 'fake']]);
    expect(shortModels(['a-1', 'a-1x']).get('a-1x')).toBe('1x');
  });

  it('reads from the change log the engine params a scene changed after a version', () => {
    const entry = (to: number, paths: string[], mode: LogEntry['mode'] = 'write'): LogEntry => ({
      id: `e${to}`,
      at: '2026-12-14T10:00:00.000Z',
      actor: 'test',
      tool: 'studio_engine_params_set',
      args: {},
      mode,
      message: '',
      version: { from: to - 1, to },
      changes: paths.map((path) => ({ path, op: 'set' as const, before: 0, after: 1 })),
      truncated: 0,
    });
    const log = [
      entry(9, ['scenes[s04].layers[sphere].params.tone']),
      entry(10, ['scenes[s04].layers[sphere].params.charge', 'draft.version']),
      entry(11, ['scenes[s03].layers[sphere].params.charge']),
      entry(12, ['scenes[s04].layers[sphere].params.charge', 'scenes[s04].layers[sky].params', 'scenes[s04].title']),
      entry(13, ['scenes[s04].layers[sphere].params.camAz'], 'refused'),
      entry(14, ['scenes[s04].layers[ball].generator']),
    ];
    expect(paramChangesSince(log, 's04', 9)).toEqual([
      { name: 'sky.params', version: 12 },
      { name: 'sphere.charge', version: 12 },
      { name: 'ball.generator', version: 14 },
    ]);
    expect(paramChangesSince(log, 's04', 14)).toEqual([]);
    expect(paramChangesSince([], 's04', 0)).toEqual([]);
  });
});
describe('the languages a scene has, as the page tells them', () => {
  const lore = (): FilmSpec => structuredClone(lore12) as FilmSpec;
  const at = (spec: FilmSpec, sceneId: string, sentence = 0) => {
    const scene = spec.scenes.find((s) => s.id === sceneId)!;
    return { scene, localMs: scene.sentences[sentence]!.startMs + 10, inPause: false };
  };

  it('lists in the Narration header only the languages the lines have text in', () => {
    const spec = lore();
    const s04 = spec.scenes.find((s) => s.id === 's04')!;
    const n = s04.sentences.length;
    expect(narrationHeader(s04, 'de', spec.languages)).toBe(`${n} lines · English, Ukrainian · no German text`);
    expect(narrationHeader(s04, 'en', spec.languages)).toBe(`${n} lines · English, Ukrainian`);
    const s02 = spec.scenes.find((s) => s.id === 's02')!;
    expect(narrationHeader(s02, 'de', spec.languages)).toBe(`${s02.sentences.length} lines · German, English, Ukrainian`);
    expect(narrationHeader({ ...s04, sentences: s04.sentences.map((x) => ({ ...x, text: {} })) }, 'en', spec.languages)).toBe(`${n} lines · no text`);
    expect(narrationHeader({ ...s04, sentences: [] }, 'en', spec.languages)).toBe('0 lines · no text');
  });

  it('marks a caption shown in another language than the one picked', () => {
    const spec = lore();
    expect(captionFallback(at(spec, 's04'), 'de')).toEqual({ sentenceId: spec.scenes[3]!.sentences[0]!.id, shown: 'en' });
    expect(captionFallback(at(spec, 's04'), 'en')).toBeNull();
    expect(captionFallback(at(spec, 's02'), 'de')).toBeNull();
    // no line spoken: nothing to mark
    expect(captionFallback({ ...at(spec, 's04'), localMs: -1 }, 'de')).toBeNull();
  });

  it('says the preview is loading instead of naming a layer it has not drawn yet', () => {
    const spec = lore();
    const m = at(spec, 's12');
    // the published flight plays on top; the city engine is parked beside it, so it is not what the label names
    expect(stageLabel(m, false)).toBe('s12 · scene11-flight');
    expect(stageLabel(m, true)).toBe('s12 · loading…');
    expect(stageLabel({ ...m, inPause: true }, false)).toBe('s12 · pause');
  });
});
