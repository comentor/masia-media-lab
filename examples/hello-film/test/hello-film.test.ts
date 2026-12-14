import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { audioTimeline, FilmSpecSchema, GENERATOR_DEFS, hasErrors, sampleCamera, sceneSpans, sentenceSounds, totalDurationMs, validate, type FilmSpec } from '@masia-media-lab/spec';

const here = (rel: string) => new URL(`../${rel}`, import.meta.url);
const specText = readFileSync(here('hello-film.json'), 'utf8');
const spec = JSON.parse(specText) as FilmSpec;
const readme = readFileSync(here('README.md'), 'utf8');

describe('hello-film.json', () => {
  it('is a valid FilmSpec v1 with no problems at all, not even warnings', () => {
    expect(FilmSpecSchema.safeParse(spec).success).toBe(true);
    const problems = validate(spec);
    expect(hasErrors(problems)).toBe(false);
    expect(problems).toEqual([]);
  });

  it('runs 15 to 25 s at 1280x720 and 30 fps, in English', () => {
    const ms = totalDurationMs(spec);
    expect(ms).toBeGreaterThanOrEqual(15_000);
    expect(ms).toBeLessThanOrEqual(25_000);
    expect(spec.size).toEqual({ w: 1280, h: 720 });
    expect(spec.fps).toBe(30);
    expect(spec.languages).toEqual(['en']);
  });

  it('draws its picture without media: every layer is a generator or text, with no src, shelf or music bed', () => {
    const layers = spec.scenes.flatMap((s) => s.layers);
    expect(new Set(layers.map((l) => l.kind))).toEqual(new Set(['procedural', 'text']));
    expect(layers.some((l) => l.src !== undefined)).toBe(false);
    expect(spec.scenes.every((s) => s.shelf.length === 0)).toBe(true);
    expect(spec.bed).toBeUndefined();
  });

  it('speaks every sentence in English with a picked take that fits, in a stock voice, over two effects', () => {
    const sounds = sentenceSounds(spec, 'en');
    expect(sounds).toHaveLength(6);
    for (const s of sounds) expect(s.state, s.sentenceId).toBe('ok');
    const takes = spec.scenes.flatMap((s) => s.sentences.flatMap((x) => x.voice?.['en']?.takes ?? []));
    for (const t of takes) expect([t.made.adapter, t.made.voice]).toEqual(['kokoro', 'af_heart']);
    const tl = audioTimeline(spec, 'en');
    expect(tl.tracks.map((t) => t.clips.length)).toEqual([6, 2, 0, 0]);
    expect(tl.tracks[1]!.clips.map((c) => c.id)).toEqual(['sfx:s02:whoosh', 'sfx:s03:chime']);
  });

  it('carries its sound as files next to it, each the size and SHA-256 the spec records, under 2 MB in all', () => {
    const files = spec.scenes.flatMap((s) => s.artifacts ?? []).filter((a) => a.kind === 'audio');
    expect(files).toHaveLength(9);
    let bytes = 0;
    for (const a of files) {
      const body = readFileSync(here(a.src));
      expect(body.length, a.src).toBe(a.bytes);
      expect(createHash('sha256').update(body).digest('hex'), a.src).toBe(a.sha256);
      bytes += statSync(here(a.src)).size;
    }
    expect(bytes).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it('seeds every generator that has a seed, so a render never depends on chance', () => {
    const seeded = spec.scenes.flatMap((s) => s.layers).filter((l) => l.generator && 'seed' in GENERATOR_DEFS[l.generator as keyof typeof GENERATOR_DEFS].params);
    expect(seeded.length).toBeGreaterThan(0);
    for (const l of seeded) expect(Number.isInteger(l.params?.['seed']), l.id).toBe(true);
  });

  it('uses the generators, the camera and the transitions the engine offers', () => {
    const generators = new Set(spec.scenes.flatMap((s) => s.layers.map((l) => l.generator)).filter(Boolean));
    for (const g of ['gradient', 'starfield', 'gosper', 'traffic']) expect(generators.has(g), g).toBe(true);
    const kinds = new Set(spec.scenes.map((s) => s.transitionIn.kind));
    expect(kinds.has('dip')).toBe(true);
    expect(kinds.has('crossfade')).toBe(true);
    for (const s of spec.scenes) {
      const last = s.camera.keys.at(-1)!;
      expect(s.camera.keys.length, s.id).toBeGreaterThanOrEqual(2);
      expect(sampleCamera(s.camera, 0), s.id).not.toEqual(sampleCamera(s.camera, last.tMs));
    }
  });

  it('has three captions, one in each scene, each about how the spec works', () => {
    const captions = spec.scenes.map((s) => s.layers.filter((l) => l.kind === 'text' && l.text?.style === 'caption'));
    expect(captions.map((c) => c.length)).toEqual([1, 1, 1]);
    const lines = captions.map((c) => c[0]!.text!.value['en']!);
    expect(lines.join(' ')).toMatch(/JSON/);
    expect(lines.join(' ')).toMatch(/pure function/);
    expect(lines.join(' ')).toMatch(/same pixels/i);
    // each caption has time to be read: at least 3 s on screen, and it ends inside its scene
    spec.scenes.forEach((s, i) => {
      const c = captions[i]![0]!;
      expect(c.endMs - c.startMs, s.id).toBeGreaterThanOrEqual(3_000);
      expect(c.endMs, s.id).toBeLessThanOrEqual(s.durMs);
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

describe('README and still', () => {
  it('is at most 25 lines and carries the one command that renders the film', () => {
    expect(readme.trimEnd().split('\n').length).toBeLessThanOrEqual(25);
    expect(readme).toContain('pnpm film render examples/hello-film/hello-film.json --out examples/hello-film/out/hello-film.mp4');
    expect(readme).toContain('film still examples/hello-film/hello-film.json');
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
