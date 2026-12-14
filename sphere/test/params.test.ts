import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LORE_PATCH_FILE, applyLorePatch, jsonLike, lorePatch, lorePatchText } from '../src/lore-patch';
import {
  FILM_SCENE_IDS, FILM_SCENES, SPHERE_DEFAULTS, SPHERE_GENERATOR, SPHERE_GROUPS, alsoSetOf, filmParams, knobDefs, patchProblems, sphereParams, sphereParamsJsonSchema,
  sphereParamsSchema,
} from '../src/params';
import { poseAt } from '../src/pose';

describe('params: one zod schema for every knob', () => {
  it('rejects open = 2 and names the knob', () => {
    expect(() => sphereParams({ open: 2 })).toThrow(/open/);
    expect(patchProblems({ open: 2 })).toEqual([expect.stringMatching(/^open: /)]);
    expect(sphereParamsSchema.safeParse({ open: 2 }).success).toBe(false);
  });

  it('rejects an unknown knob, a wrong type and a bad enum', () => {
    expect(patchProblems({ opne: 1 })).not.toEqual([]);
    expect(patchProblems({ eject: '1' })).not.toEqual([]);
    expect(patchProblems({ subject: 'moon' })).not.toEqual([]);
    expect(patchProblems({ bg: 'red' })).not.toEqual([]);
    expect(patchProblems({ seed: 1.5 })).not.toEqual([]);
  });

  it('accepts a patch of any subset, and fills the defaults on a full parse', () => {
    expect(patchProblems({ open: 1, eject: 0.25, skin: 'skin-contrast' })).toEqual([]);
    const p = sphereParams({ open: 1 });
    expect(p.open).toBe(1);
    expect(p.eject).toBe(SPHERE_DEFAULTS.eject);
    expect(p.slowmo).toBe(10);
  });

  it('every value is a number, a string or a boolean (a layer\'s params are flat)', () => {
    for (const v of Object.values(SPHERE_DEFAULTS)) expect(['number', 'string', 'boolean']).toContain(typeof v);
  });

  it('the generator table has every knob, read off the JSON Schema', () => {
    const defs = knobDefs();
    expect(Object.keys(defs).sort()).toEqual(Object.keys(SPHERE_DEFAULTS).sort());
    expect(defs.open).toMatchObject({ type: 'number', default: 0, min: 0, max: 1 });
    expect(defs.subject).toMatchObject({ type: 'string', options: ['city', 'capsule', 'both'] });
    expect(defs.seed).toMatchObject({ integer: true });
    expect((sphereParamsJsonSchema as { additionalProperties?: boolean }).additionalProperties).toBe(false);
    expect(SPHERE_GENERATOR).toBe('sphere');
  });

  it('every knob has a title and a group, and keeps its doc, in the JSON Schema an editor reads', () => {
    const props = (sphereParamsJsonSchema as { properties: Record<string, { title?: string; unit?: string; group?: string; description?: string }> }).properties;
    for (const [name, p] of Object.entries(props)) {
      expect(p.title, name).toBeTruthy();
      expect(SPHERE_GROUPS as readonly string[], name).toContain(p.group);
      expect(p.description, name).toBeTruthy();
    }
    expect(props.openAtS).toMatchObject({ title: 'Open at', unit: 's', group: 'Nest and capsule' });
    expect(props.camAz).toMatchObject({ unit: '°', group: 'Camera' });
    expect(props.open?.unit).toBeUndefined();
  });

  it('the film scenes 3 to 6 parse; scene 4 is the defaults with its own timings and camera, and no scene turns the second sphere on', () => {
    expect(FILM_SCENE_IDS).toEqual(['s03', 's04', 's05', 's06']);
    for (const id of FILM_SCENE_IDS) expect(() => filmParams(id)).not.toThrow();
    for (const id of FILM_SCENE_IDS) expect(filmParams(id).second).toBe(false);
    expect(Object.keys(FILM_SCENES.s04.params).sort()).toEqual(['camAz', 'camDist', 'ejectAtS', 'openS', 'releaseM']);
    const back = Object.fromEntries(Object.keys(FILM_SCENES.s04.params).map((k) => [k, SPHERE_DEFAULTS[k as keyof typeof SPHERE_DEFAULTS]]));
    expect(filmParams('s04', back)).toEqual(SPHERE_DEFAULTS);
    expect(filmParams('s03').camMoveEase).toBe('linear');
    expect(SPHERE_DEFAULTS.camMoveEase).toBe('log');
    expect(filmParams('s05').subject).toBe('capsule');
    expect(filmParams('s05').heat).toBe(1);
    expect(filmParams('s03').slowmo).toBe(1);
    expect(FILM_SCENES.s04.title).toBe('The button');
  });

  it('a hand edit of open, eject or hatch also stops its ramp, in the metadata an editor reads; no other knob writes more than itself', () => {
    expect(alsoSetOf('open')).toEqual({ openAtS: -1 });
    expect(alsoSetOf('eject')).toEqual({ ejectAtS: -1 });
    expect(alsoSetOf('hatch')).toEqual({ hatchAtS: -1 });
    const props = (sphereParamsJsonSchema as { properties: Record<string, { alsoSet?: Record<string, number> }> }).properties;
    expect(Object.entries(props).filter(([, p]) => p.alsoSet).map(([k, p]) => [k, p.alsoSet])).toEqual([
      ['open', { openAtS: -1 }],
      ['eject', { ejectAtS: -1 }],
      ['hatch', { hatchAtS: -1 }],
    ]);
    // held at the hand's value: the ramp does not take it to 1
    const held = filmParams('s04', { open: 0.3, ...alsoSetOf('open'), eject: 0.2, ...alsoSetOf('eject'), hatch: 0.6, ...alsoSetOf('hatch') });
    for (const t of [0, 5, 190]) expect(poseAt(held, t).mech, `t ${t}`).toMatchObject({ open: 0.3, eject: 0.2, hatch: 0.6 });
  });

  it("an editor's groups are listed in the schema's order, each has a knob, and the nest's and the second sphere's knobs keep their titles", () => {
    const props = (sphereParamsJsonSchema as { properties: Record<string, { title?: string; group?: string }> }).properties;
    const seen = [...new Set(Object.values(props).map((p) => p.group))];
    expect(seen).toEqual([...SPHERE_GROUPS]);
    const titles = (group: string): string[] => Object.values(props).filter((p) => p.group === group).map((p) => p.title ?? '');
    expect(titles('Nest and capsule')).toEqual(['Petals open', 'Open at', 'Open over', 'Eject', 'Eject at', 'Eject over', 'Release distance', 'Hatch', 'Hatch at', 'Hatch over']);
    const second = Object.entries(props).filter(([, p]) => p.group === 'Second sphere').map(([k]) => k);
    expect(second).toEqual(['second', 'secondDist', 'secondAz', 'secondEl', 'secondScale', 'secondSpin', 'secondNest', 'secondOpen']);
  });
});

describe('lore-12 patch: the params of scenes 3 and 4 for the film spec', () => {
  const film = () => ({
    version: 1,
    scenes: [
      { id: 's02', layers: [{ id: 'sphere', generator: 'sphere', params: { open: 1 } }] },
      { id: 's03', layers: [{ id: 'still', kind: 'image' }, { id: 'sphere', generator: 'sphere', params: { camDist: 75 } }] },
      { id: 's04', layers: [{ id: 'sphere', generator: 'sphere', params: {} }], sentences: [{ text: { en: 'I\u2019m here \u2014 yes.' } }] },
    ],
  });

  it('is FILM_SCENES, the file holds exactly it, and every value passes the schema', () => {
    expect(lorePatch().scenes).toEqual({ s03: FILM_SCENES.s03.params, s04: FILM_SCENES.s04.params });
    expect(readFileSync(LORE_PATCH_FILE, 'utf8')).toBe(lorePatchText());
    for (const p of Object.values(lorePatch().scenes)) expect(patchProblems(p)).toEqual([]);
  });

  it('replaces the params of the sphere layer of s03 and s04 only, and --second turns the second sphere on in both', () => {
    const before = film();
    const after = applyLorePatch(before) as ReturnType<typeof film>;
    expect(before).toEqual(film());
    expect(after.scenes[0]).toEqual(film().scenes[0]);
    expect(after.scenes[1]!.layers[0]).toEqual(film().scenes[1]!.layers[0]);
    expect((after.scenes[1]!.layers[1] as { params: unknown }).params).toEqual(FILM_SCENES.s03.params);
    expect((after.scenes[2]!.layers[0] as { params: unknown }).params).toEqual(FILM_SCENES.s04.params);
    const two = applyLorePatch(film(), lorePatch(), { second: true }) as ReturnType<typeof film>;
    expect((two.scenes[2]!.layers[0] as { params: { second?: boolean } }).params.second).toBe(true);
    expect(filmParams('s04', (two.scenes[2]!.layers[0] as { params: object }).params).second).toBe(true);
  });

  it('stops on a film without the scene, without the layer, or with another generator on it', () => {
    expect(() => applyLorePatch({ scenes: [] })).toThrow(/no scene s03/);
    const noLayer = film();
    noLayer.scenes[2]!.layers = [];
    expect(() => applyLorePatch(noLayer)).toThrow(/s04 has no layer "sphere"/);
    const other = film();
    other.scenes[1]!.layers[1]!.generator = 'city';
    expect(() => applyLorePatch(other)).toThrow(/draws "city"/);
  });

  it("writes the film back in the file's own style: its indent, and \\u escapes when it had no raw non-ASCII", () => {
    const text = `${JSON.stringify(film(), null, 2).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;
    expect(text).toContain('I\\u2019m here \\u2014 yes.');
    expect(jsonLike(JSON.parse(text), text)).toBe(text);
    expect(jsonLike({ a: 'é' }, '{\n    "a": "é"\n}')).toBe('{\n    "a": "é"\n}');
  });
});
