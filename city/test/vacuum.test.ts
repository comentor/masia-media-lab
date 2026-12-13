import { describe, expect, it } from 'vitest';
import { buildCity } from '../src/city';
import {
  assignSurfaces, INSTANCED_PARTS, panelTone, PANEL_TONE_STRENGTH, SINGLE_SURFACE, SUN_DIR, SUN_RADIANCE, SURFACE_IDS, SURFACE_MIX,
  SURFACES, TINT_SPREAD,
} from '../src/vacuum';
import { len } from '../src/vec3';

describe('vacuum: the Sun', () => {
  it('is a unit vector, above the equator of the city and off the camera\'s first axis, so neither a full disc nor a silhouette', () => {
    expect(len(SUN_DIR)).toBeCloseTo(1, 12);
    // the flight starts on the +X avenue looking in: the Sun is well to the side of that axis, not behind the camera
    expect(SUN_DIR[0]).toBeGreaterThan(0);
    expect(SUN_DIR[0]).toBeLessThan(0.7);
    expect(Math.abs(SUN_DIR[2])).toBeGreaterThan(0.5);
    expect(SUN_RADIANCE).toBeGreaterThan(0);
  });
});

describe('vacuum: the four surfaces', () => {
  it('are ceramic, aluminium, anodised and gold, each with physical numbers', () => {
    expect([...SURFACE_IDS]).toEqual(['ceramic', 'aluminium', 'anodised', 'gold']);
    for (const id of SURFACE_IDS) {
      const s = SURFACES[id];
      expect(s.id).toBe(id);
      expect(s.albedo).toBeGreaterThanOrEqual(0);
      expect(s.albedo).toBeLessThanOrEqual(0xffffff);
      expect(s.roughness).toBeGreaterThan(0);
      expect(s.roughness).toBeLessThanOrEqual(1);
      expect(s.metalness).toBeGreaterThanOrEqual(0);
      expect(s.metalness).toBeLessThanOrEqual(1);
    }
  });

  it('ceramic is matte and not metal; the metals are tighter than it and keep a little diffuse', () => {
    expect(SURFACES.ceramic.metalness).toBe(0);
    for (const id of ['aluminium', 'anodised', 'gold'] as const) {
      expect(SURFACES[id].metalness, id).toBeGreaterThan(0.5);
      expect(SURFACES[id].metalness, id).toBeLessThan(1); // metalness 1 with one light and no environment is black but for a highlight
      expect(SURFACES[id].roughness, id).toBeLessThan(SURFACES.ceramic.roughness);
    }
    // the bright ones tight, the dark anodised one softer
    expect(SURFACES.aluminium.roughness).toBeLessThan(0.45);
    expect(SURFACES.gold.roughness).toBeLessThan(0.45);
  });

  it('every part has a mix that adds up to 1 and names no surface twice', () => {
    for (const part of INSTANCED_PARTS) {
      const mix = SURFACE_MIX[part];
      expect(Object.keys(mix).sort(), part).toEqual([...SURFACE_IDS].sort());
      expect(SURFACE_IDS.reduce((a, id) => a + mix[id], 0), part).toBeCloseTo(1, 12);
      for (const id of SURFACE_IDS) expect(mix[id], `${part} ${id}`).toBeGreaterThanOrEqual(0);
    }
  });

  it('the single bodies are made of surfaces that exist', () => {
    for (const [name, id] of Object.entries(SINGLE_SURFACE)) expect(SURFACE_IDS as readonly string[], name).toContain(id);
  });
});

describe('vacuum: which body is made of what', () => {
  it('is a function of the seed, the part and the count: the same twice, in any order, and another seed gives another one', () => {
    const a = assignSurfaces(1, 'homesLit', 500);
    assignSurfaces(1, 'hoops', 900); // another part drawn in between
    const b = assignSurfaces(1, 'homesLit', 500);
    expect([...b.surface]).toEqual([...a.surface]);
    expect([...b.tint]).toEqual([...a.tint]);
    const c = assignSurfaces(2, 'homesLit', 500);
    expect([...c.surface]).not.toEqual([...a.surface]);
  });

  it('a longer run begins with the shorter one: a body\'s surface does not depend on how many others there are', () => {
    const short = assignSurfaces(7, 'discs', 100);
    const long = assignSurfaces(7, 'discs', 300);
    expect([...long.surface.slice(0, 100)]).toEqual([...short.surface]);
    expect([...long.tint.slice(0, 100)]).toEqual([...short.tint]);
  });

  it('parts draw from their own streams: two parts with the same mix are not the same assignment', () => {
    const a = assignSurfaces(1, 'avenues', 400);
    const b = assignSurfaces(1, 'hoops', 400);
    expect([...a.surface]).not.toEqual([...b.surface]);
  });

  it('follows the mix: a surface with share 0 never appears, and the others come within a few percent of theirs', () => {
    const n = 20_000;
    for (const part of INSTANCED_PARTS) {
      const { surface } = assignSurfaces(3, part, n);
      const seen = SURFACE_IDS.map(() => 0);
      for (const k of surface) seen[k] = (seen[k] as number) + 1;
      SURFACE_IDS.forEach((id, k) => {
        const want = SURFACE_MIX[part][id];
        if (want === 0) expect(seen[k], `${part} ${id}`).toBe(0);
        else expect(Math.abs((seen[k] as number) / n - want), `${part} ${id}`).toBeLessThan(0.02);
      });
    }
  });

  it('the tint of a body stays within the stated spread', () => {
    const { tint } = assignSurfaces(1, 'blobs', 5000);
    for (const t of tint) {
      expect(t).toBeGreaterThanOrEqual(1 - TINT_SPREAD - 1e-6);
      expect(t).toBeLessThanOrEqual(1 + TINT_SPREAD + 1e-6);
    }
    expect(new Set(tint).size).toBeGreaterThan(1000);
  });

  it('asks nothing of the city: the geometry hash of a seed is what it was', () => {
    // assignSurfaces draws from its own labelled stream and never from the generator's; the hash is pinned by test/city.test.ts
    const before = buildCity(1).hash;
    assignSurfaces(1, 'discs', 1000);
    expect(buildCity(1).hash).toBe(before);
  });
});

describe('vacuum: the tone of a painted body', () => {
  it('drops the hue and keeps a softened brightness, centred on 1, inside its limit', () => {
    const colors = Float32Array.from([
      0.2, 0.4, 0.6, 0.2, 0.4, 0.6, 0.2, 0.4, 0.6, // one navy panel
      0.85, 0.77, 0.55, 0.85, 0.77, 0.55, 0.85, 0.77, 0.55, // one sand panel
      0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, // one dark grey panel
    ]);
    const tone = panelTone(colors);
    expect(tone).toHaveLength(colors.length);
    for (let v = 0; v < tone.length; v += 3) {
      expect(tone[v + 1]).toBe(tone[v]);
      expect(tone[v + 2]).toBe(tone[v]);
      expect(Math.abs((tone[v] as number) - 1)).toBeLessThanOrEqual(0.25 + 1e-6);
    }
    // brighter source panel, brighter tone
    expect(tone[9]).toBeGreaterThan(tone[0] as number);
    expect(tone[0]).toBeGreaterThan(tone[18] as number);
    expect(PANEL_TONE_STRENGTH).toBeLessThan(1);
  });

  it('a body of one colour has no panel-to-panel difference', () => {
    const tone = panelTone(new Float32Array(30).fill(0.4));
    for (const t of tone) expect(t).toBe(1);
  });
});
