import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FILM_PARAMS, PickupParamsSchema, artifactParams, pickupParams } from '../src/params.ts';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('params', () => {
  it('every field has the film value as its default and is flat', () => {
    const p = pickupParams();
    for (const [k, v] of Object.entries(p)) expect(['number', 'string', 'boolean'], k).toContain(typeof v);
    expect(Object.keys(p).length).toBe(Object.keys(PickupParamsSchema.shape).length);
    expect(p.speedPxS).toBe(264);
    expect(p.page).toBe(8);
  });

  it('marks every artifact param with the kinds it accepts', () => {
    const a = artifactParams();
    expect(a.gags).toEqual(['data']);
    expect(a.packLittle).toEqual(['sprite-pack']);
    expect(a.wheel).toEqual(['engine']);
    expect(Object.keys(a).length).toBeGreaterThanOrEqual(25);
  });

  it('every artifact param names an artifact of artifacts.json of a kind it accepts, and every file is what the list says', () => {
    const list = JSON.parse(readFileSync(resolve(PKG, 'artifacts.json'), 'utf8')) as { id: string; kind: string; src: string; sha256?: string; bytes?: number }[];
    const byId = new Map(list.map((x) => [x.id, x]));
    const p = FILM_PARAMS as unknown as Record<string, string>;
    for (const [name, kinds] of Object.entries(artifactParams())) {
      const a = byId.get(p[name] as string);
      expect(a, `${name} = ${p[name]}`).toBeTruthy();
      expect(kinds, name).toContain(a!.kind);
    }
    let total = 0;
    for (const a of list) {
      expect(a.src.startsWith('../../pickup/'), a.id).toBe(true);
      if (a.sha256) {
        const bytes = readFileSync(resolve(PKG, a.src.slice('../../pickup/'.length)));
        expect(createHash('sha256').update(bytes).digest('hex'), a.id).toBe(a.sha256);
        expect(bytes.length, a.id).toBe(a.bytes);
        total += bytes.length;
      } else {
        // code artifacts (the engine, the wheel) carry no hash: they change with every commit, but the file must exist
        expect(a.kind, a.id).toBe('engine');
        expect(readFileSync(resolve(PKG, a.src.slice('../../pickup/'.length)), 'utf8').length, a.id).toBeGreaterThan(0);
      }
    }
    expect(total).toBeLessThan(15 * 1024 * 1024);
  });

  it('refuses values out of range', () => {
    expect(() => pickupParams({ page: 10 })).toThrow();
    expect(() => pickupParams({ speedPxS: -1 })).toThrow();
  });

  it('turns into a JSON schema a model can read', () => {
    const js = z.toJSONSchema(PickupParamsSchema, { io: 'input' }) as { properties: Record<string, { default?: unknown; description?: string }> };
    expect(js.properties.speedPxS?.default).toBe(FILM_PARAMS.speedPxS);
    for (const [k, v] of Object.entries(js.properties)) expect(v.description, k).toBeTruthy();
  });
});
