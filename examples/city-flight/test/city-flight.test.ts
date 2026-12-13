import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FilmSpecSchema, cityFlight, cityFlightSet, hasErrors, sceneSpans, totalDurationMs, validate, type FilmSpec, type Layer,
} from '@masia-media-lab/spec';

const here = (rel: string) => new URL(`../${rel}`, import.meta.url);
const specText = readFileSync(here('city-flight.json'), 'utf8');
const spec = JSON.parse(specText) as FilmSpec;
const readme = readFileSync(here('README.md'), 'utf8');
const worlds = (): Layer[] => spec.scenes.map((s) => s.layers.find((l) => l.generator === 'city')!);

describe('city-flight.json', () => {
  it('is a valid FilmSpec v1 with no problems at all, not even warnings', () => {
    expect(FilmSpecSchema.safeParse(spec).success).toBe(true);
    const problems = validate(spec);
    expect(hasErrors(problems)).toBe(false);
    expect(problems).toEqual([]);
  });

  it('runs 12 s at 1280x720 and 30 fps, in English', () => {
    expect(totalDurationMs(spec)).toBe(12_000);
    expect(spec.size).toEqual({ w: 1280, h: 720 });
    expect(spec.fps).toBe(30);
    expect(spec.languages).toEqual(['en']);
  });

  it('needs no media: a city layer and captions, nothing with a src, shelf or music bed', () => {
    const layers = spec.scenes.flatMap((s) => s.layers);
    expect(new Set(layers.map((l) => l.kind))).toEqual(new Set(['procedural', 'text']));
    expect(layers.filter((l) => l.kind === 'procedural').every((l) => l.generator === 'city')).toBe(true);
    expect(layers.some((l) => l.src !== undefined)).toBe(false);
    expect(spec.scenes.every((s) => s.shelf.length === 0)).toBe(true);
    expect(spec.bed).toBeUndefined();
  });

  it('names its seed, so a render never depends on chance', () => {
    for (const l of worlds()) expect(Number.isInteger(l.params?.['seed']), l.id).toBe(true);
  });

  it('is one flight cut in two scenes: the second layer starts where the first one stopped', () => {
    const [a, b] = worlds() as [Layer, Layer];
    const one = cityFlight(a.params);
    const two = cityFlight(b.params);
    expect({ ...two, fromS: 0 }).toEqual({ ...one, fromS: 0 });
    expect(one.fromS).toBe(0);
    // scene one shows flight seconds 0..5, scene two 5..12, and the flight is 12 s: the film is the whole flight, once
    expect(two.fromS).toBe((a.endMs - a.startMs) / 1000);
    expect(two.fromS + (b.endMs - b.startMs) / 1000).toBe(one.flightS);
  });

  it('keeps the camera still, so no edge of the layer is ever shown', () => {
    for (const s of spec.scenes) {
      for (const k of s.camera.keys) expect(k, s.id).toMatchObject({ x: 0, y: 0, zoom: 1 });
    }
  });

  it('has a caption in each scene, with time to read it, ending inside its scene', () => {
    spec.scenes.forEach((s) => {
      const captions = s.layers.filter((l) => l.kind === 'text' && l.text?.style === 'caption');
      expect(captions, s.id).toHaveLength(1);
      expect(captions[0]!.endMs - captions[0]!.startMs, s.id).toBeGreaterThanOrEqual(3_000);
      expect(captions[0]!.endMs, s.id).toBeLessThanOrEqual(s.durMs);
    });
  });

  it('ids are unique and scenes are laid end to end without gaps', () => {
    expect(new Set(spec.scenes.map((s) => s.id)).size).toBe(spec.scenes.length);
    const spans = sceneSpans(spec);
    spans.forEach((sp, i) => {
      if (i > 0) expect(sp.startMs).toBe(spans[i - 1]!.endMs);
    });
  });

  it('is plain ASCII with no em dash, so it is safe to quote anywhere', () => {
    expect(/[^\x00-\x7f]/.test(specText)).toBe(false);
  });
});

describe('changing the flight', () => {
  it('a new seed on both scenes is still a valid film that no longer flies the same city', () => {
    let next = spec;
    for (const s of spec.scenes) {
      const out = cityFlightSet(next, { sceneId: s.id, layerId: 'world', seed: 7 }, { expectedDraftVersion: next.draft.version });
      expect(out.ok).toBe(true);
      if (out.ok) next = out.spec;
    }
    expect(worldsOf(next).map((l) => cityFlight(l.params).seed)).toEqual([7, 7]);
    expect(hasErrors(validate(next))).toBe(false);
  });

  it('a flight too short for the layers is refused for what it is, and a flight of a layer that is not one', () => {
    const tooShort = cityFlightSet(spec, { sceneId: 's01', layerId: 'world', flightS: 4 }, { expectedDraftVersion: 0 });
    expect(tooShort).toMatchObject({ ok: false, code: 'LAYER_ILLEGAL' });
    const notCity = cityFlightSet(spec, { sceneId: 's01', layerId: 'caption-1', seed: 2 }, { expectedDraftVersion: 0 });
    expect(notCity).toMatchObject({ ok: false, code: 'NOT_CITY' });
  });

  it('a flight shortened under what the scenes show is a warning, not a refusal: the camera holds its last view', () => {
    const out = cityFlightSet(spec, { sceneId: 's02', layerId: 'world', flightS: 9, holdS: 0, gronoS: 0, nodeS: 0, finalS: 1 }, { expectedDraftVersion: 0 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const warnings = validate(out.spec).filter((p) => p.severity === 'warning');
    expect(warnings.map((w) => w.message)).toEqual(['city flight: the layer plays to flight second 12 but the flight is 9 s long: the camera holds its last view for the last 3 s']);
  });
});

const worldsOf = (s: FilmSpec): Layer[] => s.scenes.map((sc) => sc.layers.find((l) => l.generator === 'city')!);

describe('README and still', () => {
  it('is at most 25 lines and carries the one command that renders the film', () => {
    expect(readme.trimEnd().split('\n').length).toBeLessThanOrEqual(25);
    expect(readme).toContain('pnpm film render examples/city-flight/city-flight.json --out examples/city-flight/out/city-flight.mp4');
    expect(readme).toContain('film still examples/city-flight/city-flight.json');
  });

  it('every relative link and image resolves', () => {
    const links = [...readme.matchAll(/\]\(([^)#\s]+)\)/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(existsSync(here(link)), link).toBe(true);
  });

  it('still.png is a 1280x720 PNG', () => {
    const png = readFileSync(here('still.png'));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.readUInt32BE(16)).toBe(1280);
    expect(png.readUInt32BE(20)).toBe(720);
  });
});
