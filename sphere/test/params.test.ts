import { describe, expect, it } from 'vitest';
import {
  FILM_SCENE_IDS, FILM_SCENES, SPHERE_DEFAULTS, SPHERE_GENERATOR, SPHERE_GROUPS, filmParams, knobDefs, patchProblems, sphereParams, sphereParamsJsonSchema,
  sphereParamsSchema,
} from '../src/params';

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

  it('the film scenes 3 to 6 parse, and scene 4 is the defaults', () => {
    expect(FILM_SCENE_IDS).toEqual(['s03', 's04', 's05', 's06']);
    for (const id of FILM_SCENE_IDS) expect(() => filmParams(id)).not.toThrow();
    expect(filmParams('s04')).toEqual(SPHERE_DEFAULTS);
    expect(filmParams('s05').subject).toBe('capsule');
    expect(filmParams('s05').heat).toBe(1);
    expect(filmParams('s03').slowmo).toBe(1);
    expect(FILM_SCENES.s04.title).toBe('The button');
  });
});
