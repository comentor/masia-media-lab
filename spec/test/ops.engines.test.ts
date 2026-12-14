import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  FilmSpecSchema, KeyframeTrackSchema, NEURAL_CONTROLS, NeuralPassSchema, NeuralRunSchema, artifactAttach, artifactDetach, artifactParam, artifactUsers, artifactsRead, describeUser, cameraKeysSet, engineParams, engineParamsJsonSchema, engineParamsSet,
  engineParamsSource, engineReads, hasErrors, layerAdd, neuralPackStale, planSceneSplit, registerEngineParams, registerEngineReads, resolveEngineParams, sceneParamsHash, sceneSplit, sentenceSet, validate,
  type Artifact, type ArtifactUser, type Candidate, type FilmSpec, type KeyframeTrack, type NeuralPass,
} from '../src/index.ts';
import { deepFreeze, edit, loadExample, ok, refused, V0, V1 } from './helpers.ts';

const lore = (): FilmSpec => deepFreeze(loadExample('lore-short'));
const kinds = (spec: FilmSpec): string[] => validate(spec).map((p) => p.kind);

const MODEL: Artifact = { id: 'globe', kind: 'model', title: 'Globe', src: 'media/globe.glb', bytes: 120_000 };
const TEX: Artifact = { id: 'sea', kind: 'texture', title: 'Sea', src: 'media/sea.webp' };

/** A stand-in for a scene engine package: the shape D2-D5 register, on the `sphere` id. */
const sphereParams = z
  .object({
    model: artifactParam('model').default('globe').describe('The globe model'),
    skin: artifactParam(['texture', 'image']).default('').describe('Texture over the globe; empty = none'),
    radius: z.number().min(0.1).max(3).default(1).describe('Radius, frame heights'),
    spin: z.boolean().default(true),
    yawFrom: z.number().default(0),
    yawTo: z.number().default(90),
  })
  .refine((p) => p.yawTo >= p.yawFrom, { message: 'yawTo must not be below yawFrom' });

let undo: Array<() => void> = [];
afterEach(() => {
  for (const u of undo.reverse()) u();
  undo = [];
});
const withSphere = (): void => {
  undo.push(registerEngineParams('sphere', sphereParams));
};

/** lore-short with the globe and sea artifacts and a sphere layer `ball` on s01 (draft version 3). */
function sphereFilm(params: Record<string, number | string | boolean> = {}): FilmSpec {
  let s = loadExample('lore-short');
  s = ok(artifactAttach(s, { sceneId: 's01', artifact: MODEL }, V0)).spec;
  s = ok(artifactAttach(s, { sceneId: 's01', artifact: TEX }, V1)).spec;
  s = ok(layerAdd(s, { sceneId: 's01', layer: { id: 'ball', kind: 'procedural', generator: 'sphere', params, startMs: 0, endMs: 6_700 } }, { expectedDraftVersion: 2 })).spec;
  return deepFreeze(s);
}

describe('the film files written before artifacts and engines', () => {
  it('still parse to the same JSON and validate without a new problem', () => {
    for (const name of ['lore-short', 'lore-12'] as const) {
      const raw = JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8'));
      expect(FilmSpecSchema.parse(raw), name).toEqual(raw);
      expect(hasErrors(validate(FilmSpecSchema.parse(raw))), name).toBe(false);
      expect(kinds(FilmSpecSchema.parse(raw)).filter((k) => k.startsWith('artifact') || k.startsWith('neural')), name).toEqual([]);
    }
  });
});

describe('engine params registry', () => {
  it('builds the schema of a built-in generator from the spec table, with every default', () => {
    expect(engineParamsSource('gradient')).toBe('table');
    expect(engineParams('gradient')!.parse({})).toEqual({ from: '#0b1030', to: '#5b7fb5', angleDeg: 180 });
    const js = engineParamsJsonSchema('city')!;
    expect(js['type']).toBe('object');
    expect(Object.keys(js['properties'] as object)).toContain('timeOffsetMs');
    expect(engineParamsSource('sphere')).toBe('none');
    expect(engineParamsJsonSchema('sphere')).toBeNull();
    expect(engineParams('plasma')).toBeUndefined();
  });

  it('carries a title, a unit and a group to the JSON Schema an editor reads, and keeps the doc', () => {
    const js = engineParamsJsonSchema('city')! as { properties: Record<string, Record<string, unknown>> };
    expect(js.properties['flightS']).toMatchObject({ title: 'Flight length', unit: 's', group: 'Flight', default: 6 });
    expect(String(js.properties['flightS']!['description'])).toMatch(/whole flight/);
    expect(js.properties['seed']).toMatchObject({ title: 'Seed', group: 'City' });
    expect(js.properties['seed']!['unit']).toBeUndefined();
    expect(js.properties['timeOffsetMs']).toMatchObject({ title: 'Time offset', unit: 'ms', group: 'Time' });
    // a generator without labels keeps its keys as they were
    const gradient = engineParamsJsonSchema('gradient')! as { properties: Record<string, Record<string, unknown>> };
    expect(gradient.properties['from']!['title']).toBeUndefined();
  });

  it('takes a scene engine schema, wins over nothing, and can be taken back', () => {
    const off = registerEngineParams('sphere', sphereParams);
    expect(engineParamsSource('sphere')).toBe('registered');
    const js = engineParamsJsonSchema('sphere')! as { properties: Record<string, { artifact?: unknown; default?: unknown }> };
    expect(js.properties['model']).toMatchObject({ artifact: ['model'], default: 'globe' });
    expect(resolveEngineParams('sphere', { radius: 9, spin: false })).toMatchObject({ model: 'globe', radius: 1, spin: false, timeOffsetMs: 0 });
    off();
    expect(engineParamsSource('sphere')).toBe('none');
  });

  it('refuses a schema it could not use', () => {
    expect(() => registerEngineParams('plasma' as never, z.object({}))).toThrow(/not a generator id/);
    expect(() => registerEngineParams('island', z.object({ seed: z.number() }))).toThrow(/default for every field/);
    expect(() => registerEngineParams('island', z.object({ timeOffsetMs: z.number().default(0) }))).toThrow(/reserved/);
    expect(() => registerEngineParams('island', z.object({ at: z.array(z.number()).default([]) }))).toThrow(/numbers, strings and booleans/);
  });
});

describe('artifacts', () => {
  it('attaches with the next free id of its kind, replaces only when asked, and keeps the film valid', () => {
    const s = lore();
    const a = ok(artifactAttach(s, { sceneId: 's02', artifact: { kind: 'texture', title: 'Sea', src: 'sea.webp' } }, V0));
    expect(a.spec.scenes[1]!.artifacts).toEqual([{ id: 'texture1', kind: 'texture', title: 'Sea', src: 'sea.webp' }]);
    expect(a.changes[0]).toMatchObject({ kind: 'artifact.attach', sceneId: 's02', field: 'artifacts.texture1' });
    expect(a.spec.draft.version).toBe(1);
    refused(artifactAttach(a.spec, { sceneId: 's02', artifact: { id: 'texture1', kind: 'image', title: 'x', src: 'x.png' } }, V1), 'ID_TAKEN');
    const b = ok(artifactAttach(a.spec, { sceneId: 's02', artifact: { id: 'texture1', kind: 'texture', title: 'Sea 2', src: 'sea2.webp' }, replace: true }, V1));
    expect(b.spec.scenes[1]!.artifacts![0]!.src).toBe('sea2.webp');
    expect(ok(artifactAttach(b.spec, { sceneId: 's02', artifact: b.spec.scenes[1]!.artifacts![0]!, replace: true }, { expectedDraftVersion: 2 })).changes).toEqual([]);
    refused(artifactAttach(s, { sceneId: 's09', artifact: TEX }, V0), 'SCENE_UNKNOWN');
    refused(artifactAttach(s, { sceneId: 's01', artifact: { ...TEX, sha256: 'nope' } }, V0), 'BAD_ARGS');
  });

  it('names a duplicate id, a param that points nowhere, and a param that points at the wrong kind', () => {
    withSphere();
    const dup = edit(lore(), (d) => { d.scenes[0]!.artifacts = [TEX, { ...TEX }]; });
    expect(kinds(dup)).toContain('artifact-duplicate-id');
    const film = sphereFilm();
    expect(hasErrors(validate(film))).toBe(false);
    const missing = edit(film, (d) => { d.scenes[0]!.layers.at(-1)!.params = { model: 'moon' }; });
    const p = validate(missing).find((x) => x.kind === 'artifact-unknown')!;
    expect(p).toMatchObject({ severity: 'error', sceneId: 's01', layerId: 'ball' });
    expect(p.message).toContain('moon');
    const wrongKind = edit(film, (d) => { d.scenes[0]!.layers.at(-1)!.params = { skin: 'globe' }; });
    expect(kinds(wrongKind)).toContain('artifact-kind');
    // An empty artifact param means "none": no problem.
    expect(hasErrors(validate(edit(film, (d) => { d.scenes[0]!.layers.at(-1)!.params = { skin: '' }; })))).toBe(false);
  });

  it('refuses to detach what a layer still uses (also by the engine default) and lists who', () => {
    withSphere();
    const film = sphereFilm();
    const r = refused(artifactDetach(film, { sceneId: 's01', artifactId: 'globe' }, { expectedDraftVersion: 3 }), 'ARTIFACT_IN_USE');
    expect(r.details!['users']).toEqual([{ layerId: 'ball', param: 'model', explicit: false }]);
    const sea = ok(artifactDetach(film, { sceneId: 's01', artifactId: 'sea' }, { expectedDraftVersion: 3 }));
    expect(sea.spec.scenes[0]!.artifacts!.map((a) => a.id)).toEqual(['globe']);
    refused(artifactDetach(film, { sceneId: 's01', artifactId: 'nope' }, { expectedDraftVersion: 3 }), 'ARTIFACT_UNKNOWN');
    const bare = ok(artifactDetach(ok(artifactAttach(lore(), { sceneId: 's03', artifact: TEX }, V0)).spec, { sceneId: 's03', artifactId: 'sea' }, V1));
    expect('artifacts' in bare.spec.scenes[2]!).toBe(false);
  });

  it('reads the artifacts with their users, every layer with what it names, and the schema of each engine', () => {
    withSphere();
    const film = edit(sphereFilm({ skin: 'sea' }), (d) => { d.scenes[0]!.layers.at(-1)!.params!['model'] = 'ghost'; });
    const r = artifactsRead(film, { sceneId: 's01' });
    if (!r.ok) throw new Error(r.message);
    expect(r.artifacts.map((a) => [a.id, a.usedBy])).toEqual([['globe', []], ['sea', [{ layerId: 'ball', param: 'skin', explicit: true }]]]);
    expect(r.layers.find((l) => l.layerId === 'ball')!.uses).toEqual([
      { param: 'skin', artifactId: 'sea', explicit: true, missing: false },
      { param: 'model', artifactId: 'ghost', explicit: true, missing: true },
    ]);
    expect(Object.keys(r.engines).sort()).toEqual(['gradient', 'sphere', 'starfield']);
    expect(r.engines['sphere']!.source).toBe('registered');
    refused(artifactsRead(film, { sceneId: 'zz' }), 'SCENE_UNKNOWN');
  });

  it('counts the engine layer for the engine files of its scene, the keyframes for their control pack and the bed for its file', () => {
    const film = deepFreeze(loadExample('lore-12'));
    const users = (sceneId: string, id: string, spec: FilmSpec = film) => artifactUsers(spec.scenes.find((s) => s.id === sceneId)!, id, spec);
    // the engine and the code it runs: named by its id, by the folder of its file, else the scene's one engine layer
    expect(users('s12', 'city-engine')).toEqual([{ layerId: 'city', engine: true }]);
    expect(users('s12', 'city-flight')).toEqual([{ layerId: 'city', engine: true }]);
    expect(users('s04', 'sphere-mechanism')).toEqual([{ layerId: 'sphere', engine: true }]);
    expect(users('s10', 'comic-flip')).toEqual([{ layerId: 'comic-flip', engine: true }]);
    expect(users('s08', 'wheel')).toEqual([{ layerId: 'pickup', engine: true }]);
    // as the editor's working copy names the files: flat, in media/
    const flat = edit(film, (d) => {
      for (const s of d.scenes) for (const a of s.artifacts ?? []) a.src = `media/${a.src.split('/').pop()}`;
    });
    expect(users('s08', 'wheel', flat)).toEqual([{ layerId: 'pickup', engine: true }]);
    expect(users('s12', 'city-flight', flat)).toEqual([{ layerId: 'city', engine: true }]);
    // a picture in an engine's scene is not the engine's for being there
    expect(users('s12', 'whole-city')).toEqual([]);
    // the scene take that plays
    expect(users('s12', 'vo.s12.en.w1')).toEqual([{ lang: 'en', takeId: 'w1' }]);
    // the keyframe track's control pack, and the bed playing the file of an audio artifact
    const more = edit(film, (d) => {
      const s12 = d.scenes.find((s) => s.id === 's12')!;
      s12.keyframes = { controlPack: 'control-pack', model: 'm', prompt: 'p', keyframes: [], segments: [] };
      d.bed = { src: s12.artifacts!.find((a) => a.id === 'vo.s12.en.w1')!.src, gainDb: -12, fadeInMs: 0, fadeOutMs: 0 };
    });
    expect(users('s12', 'control-pack', more)).toEqual([{ keyframes: true }]);
    expect(users('s12', 'vo.s12.en.w1', more)).toEqual([{ lang: 'en', takeId: 'w1' }, { bed: true }]);
    expect(([{ layerId: 'city', engine: true }, { keyframes: true }, { bed: true }] as ArtifactUser[]).map(describeUser)).toEqual(['layer city (its engine)', 'the keyframe track (control pack)', "the film's music bed"]);
    // and so detaching any of them is refused, the users named
    const r = refused(artifactDetach(film, { sceneId: 's12', artifactId: 'city-flight' }, V0), 'ARTIFACT_IN_USE');
    expect(r.message).toContain('layer city (its engine)');
    refused(artifactDetach(more, { sceneId: 's12', artifactId: 'control-pack' }, V0), 'ARTIFACT_IN_USE');
    const read = artifactsRead(film, { sceneId: 's12' });
    if (!read.ok) throw new Error(read.message);
    expect(read.artifacts.filter((a) => a.usedBy.length === 0).map((a) => a.id)).toEqual(['home-sphere', 'node', 'whole-city', 'control-pack']);
    // the published clips the scene plays are used by the layers that draw them, and the parked still by its layer
    const drawn = read.artifacts.filter((a) => a.id.startsWith('pub.'));
    expect(drawn.length).toBe(2);
    for (const a of drawn) expect(a.usedBy.map((u) => u.draws), a.id).toEqual([true]);
    expect(users('s12', 'film-still')).toEqual([{ layerId: 'still', draws: true }]);
    expect(describeUser({ layerId: 'flight', draws: true })).toBe('layer flight (it draws the file)');
  });

  it('counts the engine layer for the artifacts its engine declares it reads by itself (registerEngineReads), and the page sees the declaration', () => {
    const film = deepFreeze(loadExample('lore-12'));
    const users = (sceneId: string, id: string, spec: FilmSpec = film) => artifactUsers(spec.scenes.find((s) => s.id === sceneId)!, id, spec);
    // undeclared, a file no param names is no one's: the papyrus engine reads its glyph atlas through its glyph map, not by a param
    expect(users('s11', 'glyph-atlas')).toEqual([]);
    expect(engineReads('papyrus')).toEqual([]);
    undo.push(registerEngineReads('papyrus', ['glyphs', 'glyph-atlas', 'texts']));
    expect(engineReads('papyrus')).toEqual(['glyphs', 'glyph-atlas', 'texts']);
    expect(users('s11', 'glyph-atlas')).toEqual([{ layerId: 'papyrus', reads: true }]);
    expect(users('s11', 'texts')).toEqual([{ layerId: 'papyrus', reads: true }]);
    // the same ids in a scene without that engine are not its: s10 has words-en too, read by comic-flip only if comic-flip says so
    expect(users('s10', 'words-en')).toEqual([]);
    // as the editor's working copy names the files (flat, in media/): the id decides, not the path
    const flat = edit(film, (d) => {
      for (const s of d.scenes) for (const a of s.artifacts ?? []) a.src = `media/${a.src.split('/').pop()}`;
    });
    expect(users('s11', 'texts', flat)).toEqual([{ layerId: 'papyrus', reads: true }]);
    expect(describeUser({ layerId: 'papyrus', reads: true })).toBe('layer papyrus (its engine reads it)');
    const r = refused(artifactDetach(film, { sceneId: 's11', artifactId: 'glyph-atlas' }, V0), 'ARTIFACT_IN_USE');
    expect(r.message).toContain('layer papyrus (its engine reads it)');
    const read = artifactsRead(film, { sceneId: 's11' });
    if (!read.ok) throw new Error(read.message);
    expect(read.artifacts.find((a) => a.id === 'texts')!.usedBy).toEqual([{ layerId: 'papyrus', reads: true }]);
    // a param that names the artifact already says so: the declaration does not list the layer twice
    withSphere();
    undo.push(registerEngineReads('sphere', ['globe', 'sea']));
    const s = sphereFilm();
    expect(artifactUsers(s.scenes[0]!, 'globe', s)).toEqual([{ layerId: 'ball', param: 'model', explicit: false }]);
    expect(artifactUsers(s.scenes[0]!, 'sea', s)).toEqual([{ layerId: 'ball', reads: true }]);
    // the JSON schema an editor page is sent carries the declaration, since the page registers no engine
    expect(engineParamsJsonSchema('sphere')).toMatchObject({ reads: ['globe', 'sea'] });
    expect(() => registerEngineReads('nope' as 'sphere', ['x'])).toThrow(/not a generator id/);
  });

  it('goes with the second half of a split scene too', () => {
    const film = ok(artifactAttach(loadExample('lore-short'), { sceneId: 's01', artifact: TEX }, V0)).spec;
    const p = planSceneSplit(film, { id: 's01', beforeSentence: 's01.2' });
    if (!p.ok) throw new Error(p.message);
    const done = ok(sceneSplit(film, { id: 's01', beforeSentence: 's01.2', planHash: p.planHash }, V1));
    expect(done.spec.scenes[0]!.artifacts).toEqual([TEX]);
    expect(done.spec.scenes[1]!.artifacts).toEqual([TEX]);
    expect(hasErrors(validate(done.spec))).toBe(false);
  });
});

describe('neural passes', () => {
  const SHAPE_PASS = { status: 'PASS', frames: 9, bar: 0.65, ownMargin: 0.1, failedFrames: 1, failedFramesRelative: 0, worstCorrelation: 0.6, worstFrame: 4, medianCorrelation: 0.91, reads: 'depth+masks' } as const;
  const pass = (over: Partial<NeuralPass> = {}): NeuralPass => ({
    id: 'n1',
    adapter: 'depth-ctrl',
    controlPack: 'pack',
    runs: [{ id: 'r1', model: 'video-model-a', seed: 7, video: 'media/n1-r1.mp4', gates: { shape: SHAPE_PASS, sky: { framesRead: 9, medianShare: 0.01, worstShare: 0.2, worstFrame: 4, framesOver: 1 } } }],
    pick: 'r1',
    ...over,
  });
  const PACK: Artifact = { id: 'pack', kind: 'data', title: 'Control pack', src: 'media/pack.zip' };

  it('are valid when the control pack is an artifact and the pick is one of the runs', () => {
    const film = edit(lore(), (d) => { d.scenes[0]!.artifacts = [PACK]; d.scenes[0]!.neural = [pass()]; });
    expect(FilmSpecSchema.safeParse(film).success).toBe(true);
    expect(hasErrors(validate(film))).toBe(false);
    expect(artifactsRead(film, { sceneId: 's01' })).toMatchObject({ artifacts: [{ id: 'pack', usedBy: [{ neuralId: 'n1' }] }] });
    refused(artifactDetach(film, { sceneId: 's01', artifactId: 'pack' }, V0), 'ARTIFACT_IN_USE');
  });

  it('name a control pack that is not attached and a pick that is not a run', () => {
    const film = edit(lore(), (d) => { d.scenes[0]!.neural = [pass({ pick: 'r9' })]; });
    expect(kinds(film)).toEqual(expect.arrayContaining(['neural-control-pack-unknown', 'neural-pick-unknown']));
    const twice = edit(lore(), (d) => { d.scenes[0]!.artifacts = [PACK]; d.scenes[0]!.neural = [pass(), pass()]; });
    expect(kinds(twice)).toContain('duplicate-id');
  });

  it('keep what steered a run and which params the pack was rendered from, through a parse and back, and refuse them empty', () => {
    const r1 = pass().runs[0]!;
    const told = pass({ packRendered: { paramsHash: 'p'.repeat(16), draftVersion: 3 }, runs: [{ ...r1, control: 'edges' }, { ...r1, id: 'r2', control: 'none' }, { ...r1, id: 'r3', control: 'normals' }] });
    const film = edit(lore(), (d) => { d.scenes[0]!.artifacts = [PACK]; d.scenes[0]!.neural = [told]; });
    const back = FilmSpecSchema.parse(JSON.parse(JSON.stringify(film)));
    expect(back).toEqual(film);
    expect(back.scenes[0]!.neural![0]!.packRendered).toEqual({ paramsHash: 'p'.repeat(16), draftVersion: 3 });
    expect(back.scenes[0]!.neural![0]!.runs.map((r) => r.control)).toEqual(['edges', 'none', 'normals']);
    expect(hasErrors(validate(film))).toBe(false);
    expect(NEURAL_CONTROLS).toEqual(['depth', 'edges', 'masks', 'none']);
    // Both are optional: a pass and a run that say neither stay as they were.
    expect(NeuralPassSchema.parse(pass())).toEqual(pass());
    expect(NeuralRunSchema.safeParse({ ...r1, control: '' }).success).toBe(false);
    expect(NeuralPassSchema.safeParse(pass({ packRendered: { paramsHash: '' } })).success).toBe(false);
    expect(NeuralPassSchema.safeParse(pass({ packRendered: { paramsHash: 'h', draftVersion: -1 } })).success).toBe(false);
    expect(NeuralPassSchema.safeParse(pass({ packRendered: { paramsHash: 'h' } })).success).toBe(true);
  });

  it('hash the params the engines draw from, so a pack rendered from other params is stale', () => {
    const film = sphereFilm({ radius: 2 });
    const scene = film.scenes[0]!;
    const now = sceneParamsHash(scene);
    expect(now).toMatch(/^[0-9a-f]{64}$/);
    // The order of the layers and of the params does not count; a picture, video or text layer does not count either.
    const shuffled = edit(film, (d) => {
      d.scenes[0]!.layers.reverse();
      for (const l of d.scenes[0]!.layers) if (l.params) l.params = Object.fromEntries(Object.entries(l.params).reverse());
      d.scenes[0]!.layers.push({ id: 'neural-n1', kind: 'video', src: 'runs/r1.mp4', startMs: 0, endMs: 1000, z: 9, opacity: 1 });
    });
    expect(sceneParamsHash(shuffled.scenes[0]!)).toBe(now);
    // A param changed, set to its default where it was left out, or a new engine layer: another hash.
    const changed = (fn: (d: FilmSpec) => void): string => sceneParamsHash(edit(film, fn).scenes[0]!);
    const ball = (d: FilmSpec) => d.scenes[0]!.layers.find((l) => l.id === 'ball')!;
    expect(changed((d) => { ball(d).params = { ...ball(d).params, radius: 2.5 }; })).not.toBe(now);
    expect(changed((d) => { ball(d).params = { ...ball(d).params, spin: true }; })).not.toBe(now);
    expect(changed((d) => { ball(d).generator = 'globe'; })).not.toBe(now);
    expect(changed((d) => { d.scenes[0]!.layers.push({ id: 'sky', kind: 'procedural', generator: 'gradient', startMs: 0, endMs: 1000, z: -1, opacity: 1 }); })).not.toBe(now);

    expect(neuralPackStale(scene, pass({ packRendered: { paramsHash: now, draftVersion: 3 } }))).toBe(false);
    expect(neuralPackStale(scene, pass({ packRendered: { paramsHash: 'f'.repeat(64) } }))).toBe(true);
    // A pass that does not say which params its pack was rendered from is not called stale.
    expect(neuralPackStale(scene, pass())).toBe(false);
  });

  it('name a run whose shape numbers disagree with its status', () => {
    const bad = pass({ runs: [{ ...pass().runs[0]!, gates: { shape: { ...SHAPE_PASS, failedFramesRelative: 2 } } }] });
    const film = edit(lore(), (d) => { d.scenes[0]!.artifacts = [PACK]; d.scenes[0]!.neural = [bad]; });
    expect(validate(film).filter((p) => p.kind === 'neural-run-numbers').map((p) => p.message)).toEqual(['run r1 of neural pass n1: the status says PASS but 2 frames are under their bar']);
  });
});

describe('keyframes', () => {
  const HEX = (c: string): string => c.repeat(64);
  const PACK: Artifact = { id: 'pack', kind: 'data', title: 'Control pack', src: 'media/pack', sha256: HEX('a') };
  const shape = { status: 'PASS', correlation: 0.9, bar: 0.65, own: 0.95, reads: 'masks' } as const;
  const cand = (id: string, sha: string): Candidate => ({ id, image: `kf/${id}.png`, sha256: HEX(sha), model: 'image-model', seed: 1, prompt: '', gates: { shape } });
  const inputs = { from: HEX('1'), to: null, pack: HEX('a'), frames: [0, 16] as [number, number], model: 'video-model', prompt: 'dusk' };
  const track = (over: Partial<KeyframeTrack> = {}): KeyframeTrack => ({
    controlPack: 'pack',
    model: 'video-model',
    prompt: 'dusk',
    keyframes: [
      { id: 'kf-0', tMs: 0, control: { pack: HEX('a'), frame: 0, sha256: HEX('b') }, candidates: [cand('a', '1'), cand('b', '2')], approved: 'a', approvedSha256: HEX('1') },
      { id: 'kf-1000', tMs: 1000, control: { pack: HEX('a'), frame: 16, sha256: HEX('c') }, candidates: [] },
    ],
    segments: [{ id: 'kf-0_kf-1000', from: 'kf-0', to: 'kf-1000', inputs, inputsHash: HEX('d'), runs: [] }],
    ...over,
  });

  it('keep a scene\'s track through a parse and back, and leave a scene without one as it was', () => {
    const film = edit(lore(), (d) => { d.scenes[0]!.artifacts = [PACK]; d.scenes[0]!.keyframes = track(); });
    const back = FilmSpecSchema.parse(JSON.parse(JSON.stringify(film)));
    expect(back).toEqual(film);
    expect(back.scenes[0]!.keyframes!.keyframes.map((k) => k.approved ?? null)).toEqual(['a', null]);
    expect('keyframes' in back.scenes[1]!).toBe(false);
    expect(hasErrors(validate(film))).toBe(false);
  });

  it('name a control pack that is not attached and an approval that is not one of the candidates or not its picture', () => {
    const noPack = edit(lore(), (d) => { d.scenes[0]!.keyframes = track(); });
    expect(kinds(noPack)).toContain('keyframes-control-pack-unknown');
    const k0 = track().keyframes[0]!;
    const wrongSha = edit(lore(), (d) => { d.scenes[0]!.artifacts = [PACK]; d.scenes[0]!.keyframes = track({ keyframes: [{ ...k0, approvedSha256: HEX('2') }], segments: [] }); });
    const unknown = edit(lore(), (d) => { d.scenes[0]!.artifacts = [PACK]; d.scenes[0]!.keyframes = track({ keyframes: [{ ...k0, approved: 'zz' }], segments: [] }); });
    expect(validate(wrongSha).filter((p) => p.kind === 'keyframe-approval').map((p) => p.message)).toEqual(['keyframe kf-0 approves "a", but approvedSha256 is not that picture\'s sha256']);
    expect(validate(unknown).filter((p) => p.kind === 'keyframe-approval').map((p) => p.message)).toEqual(['keyframe kf-0 approves "zz", which is not one of its candidates']);
  });

  it('refuse a candidate whose shape status says the other thing than its correlation, and ids that are not short and lower-case', () => {
    expect(KeyframeTrackSchema.safeParse(track()).success).toBe(true);
    const lying = { ...cand('a', '1'), gates: { shape: { ...shape, correlation: 0.3 } } };
    expect(KeyframeTrackSchema.safeParse(track({ keyframes: [{ ...track().keyframes[1]!, candidates: [lying] }], segments: [] })).success).toBe(false);
    expect(KeyframeTrackSchema.safeParse(track({ controlPack: 'Pack' })).success).toBe(false);
  });
});

describe('engineParamsSet', () => {
  it('patches the params of a procedural layer; null puts one back to its default', () => {
    const s = lore();
    const r = ok(engineParamsSet(s, { sceneId: 's01', layerId: 'sky', patch: { angleDeg: 90, from: '#000000' } }, V0));
    expect(r.spec.scenes[0]!.layers[0]!.params).toMatchObject({ angleDeg: 90, from: '#000000' });
    expect(r.changes.map((c) => [c.kind, c.field, c.to])).toEqual([['layer.set', 'params.angleDeg', 90], ['layer.set', 'params.from', '#000000']]);
    const back = ok(engineParamsSet(r.spec, { sceneId: 's01', layerId: 'sky', patch: { angleDeg: null } }, V1));
    expect(back.spec.scenes[0]!.layers[0]!.params).not.toHaveProperty('angleDeg');
    expect(ok(engineParamsSet(r.spec, { sceneId: 's01', layerId: 'sky', patch: { angleDeg: 90 } }, V1)).changes).toEqual([]);
  });

  it('refuses a text layer, an unknown param and a value the schema refuses', () => {
    const s = lore();
    refused(engineParamsSet(s, { sceneId: 's01', layerId: 'title', patch: { x: 1 } }, V0), 'NOT_PROCEDURAL');
    refused(engineParamsSet(s, { sceneId: 's01', layerId: 'sky', patch: { colour: 'red' } }, V0), 'PARAM_UNKNOWN');
    refused(engineParamsSet(s, { sceneId: 's01', layerId: 'sky', patch: { angleDeg: 999 } }, V0), 'LAYER_ILLEGAL');
    refused(engineParamsSet(s, { sceneId: 's01', layerId: 'sky', patch: {} }, V0), 'BAD_ARGS');
    refused(engineParamsSet(s, { sceneId: 's01', layerId: 'sky', patch: { angleDeg: 90 } }, V1), 'STALE_DRAFT');
  });

  it('takes any scalar for an engine without a schema, and checks it once the engine registers', () => {
    const film = sphereFilm();
    expect(ok(engineParamsSet(film, { sceneId: 's01', layerId: 'ball', patch: { anything: 'goes', radius: 99 } }, { expectedDraftVersion: 3 })).changes).toHaveLength(2);
    withSphere();
    refused(engineParamsSet(film, { sceneId: 's01', layerId: 'ball', patch: { anything: 'goes' } }, { expectedDraftVersion: 3 }), 'PARAM_UNKNOWN');
    refused(engineParamsSet(film, { sceneId: 's01', layerId: 'ball', patch: { radius: 99 } }, { expectedDraftVersion: 3 }), 'LAYER_ILLEGAL');
    refused(engineParamsSet(film, { sceneId: 's01', layerId: 'ball', patch: { yawFrom: 100 } }, { expectedDraftVersion: 3 }), 'LAYER_ILLEGAL');
    const moon = refused(engineParamsSet(film, { sceneId: 's01', layerId: 'ball', patch: { model: 'moon' } }, { expectedDraftVersion: 3 }), 'LAYER_ILLEGAL');
    expect(moon.message).toContain('moon');
    expect(ok(engineParamsSet(film, { sceneId: 's01', layerId: 'ball', patch: { skin: 'sea', timeOffsetMs: 500 } }, { expectedDraftVersion: 3 })).spec.scenes[0]!.layers.at(-1)!.params).toEqual({ skin: 'sea', timeOffsetMs: 500 });
  });
});

describe('a value a param pattern refuses', () => {
  /** An engine whose patterns carry no words of their own, as zod reports them: `Invalid string: must match pattern /…/`. */
  const patterned = z.object({
    bg: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).default('').describe("Background colour '#rrggbb'; empty = transparent"),
    rim: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3b3f9a'),
    code: z.string().regex(/^[A-Z]{3}$/).default('ABC').describe('Three capital letters'),
    tag: z.string().regex(/^t\d+$/).default('t1'),
    named: z.string().regex(/^n\d+$/, 'a name is n and a number').default('n1'),
  });
  const film = (): FilmSpec => {
    const s = loadExample('lore-short');
    return deepFreeze(ok(layerAdd(s, { sceneId: 's01', layer: { id: 'ball', kind: 'procedural', generator: 'sphere', params: {}, startMs: 0, endMs: 6_700 } }, V0)).spec);
  };
  const said = (patch: Record<string, string>): string => refused(engineParamsSet(film(), { sceneId: 's01', layerId: 'ball', patch }, V1), 'LAYER_ILLEGAL').message;

  it('is told in words, never as the raw pattern', () => {
    undo.push(registerEngineParams('sphere', patterned));
    for (const patch of [{ bg: 'red' }, { rim: 'blue' }, { code: 'x' }, { tag: 'q' }] as Record<string, string>[]) {
      const message = said(patch);
      expect(message, JSON.stringify(patch)).not.toMatch(/must match pattern|\/\^|\$\//);
      expect(message).toContain(Object.keys(patch)[0]!);
    }
    // a colour is named as one, and the empty value when the pattern takes it
    expect(said({ bg: 'red' })).toMatch(/colour.*#rrggbb.*empty/);
    expect(said({ rim: 'blue' })).toMatch(/colour.*#rrggbb/);
    expect(said({ rim: 'blue' })).not.toMatch(/empty/);
    // any other pattern: the param's own words, else a plain sentence
    expect(said({ code: 'x' })).toContain('Three capital letters');
    expect(said({ tag: 'q' })).toMatch(/not in the form/);
    // words a pattern brought along are kept as they are
    expect(said({ named: 'x' })).toContain('a name is n and a number');
  });
});

describe('cameraKeysSet', () => {
  it('changes, adds and removes keys by their time and keeps them in order', () => {
    const s = lore();
    const r = ok(cameraKeysSet(s, { sceneId: 's03', set: [{ tMs: 4_970, to: { zoom: 1.3 } }], add: [{ tMs: 2_000, x: 0, y: 0.02, zoom: 1.1 }], remove: [7_100] }, V0));
    expect(r.spec.scenes[2]!.camera.keys.map((k) => [k.tMs, k.zoom])).toEqual([[0, 1], [2_000, 1.1], [4_970, 1.3]]);
    expect(r.changes.map((c) => [c.kind, c.field])).toEqual([['camera.key', 'keys@7100'], ['camera.key', 'keys@4970'], ['camera.key', 'keys@2000']]);
    expect(hasErrors(validate(r.spec))).toBe(false);
    const moved = ok(cameraKeysSet(s, { sceneId: 's03', set: [{ tMs: 4_970, to: { tMs: 5_000 } }] }, V0));
    expect(moved.spec.scenes[2]!.camera.keys.map((k) => k.tMs)).toEqual([0, 5_000, 7_100]);
  });

  it('refuses a key that is not there, a key both changed and removed, and a list that breaks the camera rules', () => {
    const s = lore();
    refused(cameraKeysSet(s, { sceneId: 's03', set: [{ tMs: 1, to: { zoom: 2 } }] }, V0), 'CAMERA_KEY_UNKNOWN');
    refused(cameraKeysSet(s, { sceneId: 's03', remove: [1] }, V0), 'CAMERA_KEY_UNKNOWN');
    refused(cameraKeysSet(s, { sceneId: 's03', set: [{ tMs: 0, to: { zoom: 2 } }], remove: [0] }, V0), 'BAD_ARGS');
    refused(cameraKeysSet(s, { sceneId: 's03', add: [{ tMs: 4_970, x: 0, y: 0, zoom: 1 }] }, V0), 'CAMERA_KEYS_ILLEGAL');
    refused(cameraKeysSet(s, { sceneId: 's03' }, V0), 'BAD_ARGS');
  });
});

describe('sentenceSet', () => {
  it('changes the text of one language and the timing of one sentence, the rest stays', () => {
    const s = lore();
    const r = ok(sentenceSet(s, { sceneId: 's01', sentenceId: 's01.2', text: { en: 'New words.' }, endMs: 6_000 }, V0));
    const [a, b] = r.spec.scenes[0]!.sentences;
    expect(a).toEqual(s.scenes[0]!.sentences[0]);
    expect(b).toMatchObject({ id: 's01.2', text: { en: 'New words.' }, startMs: 1_833, endMs: 6_000 });
    expect(r.changes.map((c) => c.field)).toEqual(['s01.2.text.en', 's01.2.endMs']);
  });

  it('refuses an unknown sentence and a timing that overlaps its neighbour', () => {
    const s = lore();
    refused(sentenceSet(s, { sceneId: 's01', sentenceId: 's01.9', text: { en: 'x' } }, V0), 'SENTENCE_UNKNOWN');
    refused(sentenceSet(s, { sceneId: 's01', sentenceId: 's01.2', startMs: 1_000 }, V0), 'CUES_ILLEGAL');
    refused(sentenceSet(s, { sceneId: 's01', sentenceId: 's01.2' }, V0), 'BAD_ARGS');
  });
});
