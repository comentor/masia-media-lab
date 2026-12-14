import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FilmSpecSchema, audioTimeline, hasErrors, sceneSounds, sceneSpans, totalDurationMs, validate, resolveTime } from '../src/index.ts';
import { loadExample } from './helpers.ts';

describe('lore-short', () => {
  const spec = loadExample('lore-short');
  it('is about 30 s, 30 fps, 1280x720, English, four scenes, valid without warnings', () => {
    expect(spec.fps).toBe(30);
    expect(spec.size).toEqual({ w: 1280, h: 720 });
    expect(spec.languages).toEqual(['en']);
    expect(spec.scenes).toHaveLength(4);
    expect(totalDurationMs(spec)).toBeGreaterThan(28_000);
    expect(totalDurationMs(spec)).toBeLessThan(32_000);
    expect(validate(spec)).toEqual([]);
  });
  it('needs no downloaded media: every picture is procedural, every layer a generator or text', () => {
    const kinds = new Set(spec.scenes.flatMap((s) => s.layers.map((l) => l.kind)));
    expect([...kinds].sort()).toEqual(['procedural', 'text']);
    expect(spec.scenes.every((s) => s.layers.every((l) => l.src === undefined))).toBe(true);
  });
  it('uses every effect the player has to handle: crossfade, dip, a push-in, a pan, the character, a pause', () => {
    const tr = spec.scenes.map((s) => s.transitionIn.kind);
    expect(tr).toContain('crossfade');
    expect(tr).toContain('dip');
    expect(spec.scenes.some((s) => s.camera.keys.at(-1)!.zoom > s.camera.keys[0]!.zoom)).toBe(true);
    expect(spec.scenes.some((s) => s.camera.keys[0]!.x !== s.camera.keys.at(-1)!.x)).toBe(true);
    expect(spec.scenes.some((s) => s.masia)).toBe(true);
    expect(spec.scenes.some((s) => s.pauseMs > 0)).toBe(true);
    const generators = new Set(spec.scenes.flatMap((s) => s.layers.map((l) => l.generator)));
    for (const g of ['starfield', 'gradient', 'gosper', 'traffic']) expect(generators.has(g)).toBe(true);
  });
});

describe('lore-12', () => {
  const spec = loadExample('lore-12');
  const published = [11_220, 16_800, 25_840, 19_280, 18_160, 25_420, 31_520, 28_200, 20_260, 24_860, 27_060, 19_860];

  // The German files of scenes 1 and 3-9 read other words than these scenes say: no German take there, so no German text.
  const NO_GERMAN = ['s01', 's03', 's04', 's05', 's06', 's07', 's08', 's09', 's12'];

  it('is the published cut: twelve scenes, 268484 ms, valid; its only warnings are the German text it does not have', () => {
    expect(spec.scenes.map((s) => s.durMs)).toEqual(published);
    expect(totalDurationMs(spec)).toBe(268_484);
    const problems = validate(spec);
    expect(problems.filter((p) => p.kind !== 'language-missing')).toEqual([]);
    const missing = new Set(problems.map((p) => `${p.sceneId}:${p.path.split('.').at(-1)}`));
    expect([...missing].sort()).toEqual(NO_GERMAN.map((id) => `${id}:de`));
    expect(spec.scenes.map((s) => s.id)).toEqual(Array.from({ length: 12 }, (_, i) => `s${String(i + 1).padStart(2, '0')}`));
  });
  it('starts each scene where the published timeline does (0:00, 0:11, 0:28 ... 4:09)', () => {
    const starts = sceneSpans(spec).map((s) => Math.floor(s.startMs / 1000));
    expect(starts).toEqual([0, 11, 28, 53, 73, 91, 116, 148, 176, 196, 221, 248]);
  });
  it('keeps the published English text, typography included', () => {
    const text = (id: string) => spec.scenes.find((s) => s.id === id)!.sentences.map((x) => x.text.en).join(' ');
    expect(text('s01')).toBe("Toots! I\u2019m Masia. Cosmic fluffball, traveler, as they say, collector of spooky adventures, and, as it turns out, not the best pilot in the galaxy.");
    expect(text('s12')).toContain('Masia City. We started with one sphere.');
    expect(text('s12').endsWith('Pinky promise. Metaphorically.')).toBe(true);
    expect(spec.scenes.reduce((n, s) => n + s.sentences.length, 0)).toBeGreaterThan(75);
  });
  it('keeps every scene\'s still as its bottom layer, the picture that shows when nothing above it can draw', () => {
    spec.scenes.forEach((s, i) => {
      expect(s.layers[0]).toMatchObject({ id: 'still', kind: 'image', z: 0, src: `../../examples/lore-film/media/scene-${String(i + 1).padStart(2, '0')}.jpg` });
    });
  });
  it('plays the published film\'s own layers in every scene, each one a public file listed among the scene\'s artifacts', () => {
    for (const s of spec.scenes) {
      const playing = s.layers.filter((l) => !l.parked);
      expect(playing.length, s.id).toBeGreaterThanOrEqual(2);
      for (const l of playing) {
        expect(['image', 'video'], `${s.id} ${l.id}`).toContain(l.kind);
        expect(l.src, `${s.id} ${l.id}`).toMatch(/^https:\/\/media\.masia\.to\/landing-video\/story\//);
        expect(s.artifacts?.some((a) => a.src === l.src), `${s.id} ${l.id} is an artifact of its scene`).toBe(true);
      }
      // nothing the lab makes up is drawn over the film: no generator plays, and the placeholder Masia is gone
      expect(playing.filter((l) => l.generator), s.id).toEqual([]);
      expect(s.masia, s.id).toBeUndefined();
      // the camera of the film is in its layers' keys
      expect(s.camera.keys, s.id).toEqual([]);
    }
    const ids = (id: string) => spec.scenes.find((s) => s.id === id)!.layers.filter((l) => !l.parked).map((l) => l.id);
    expect(ids('s01')).toEqual(expect.arrayContaining(['canvas.f1', 'veil.f1', 'book.f2.1', 'flip-12.f2', 'flip-23.f2']));
    expect(ids('s02')).toContain('road');
    expect(ids('s02').filter((id) => id.startsWith('ship-')).length).toBeGreaterThanOrEqual(20);
    expect(ids('s03')).toEqual(expect.arrayContaining(['canvas', 'galaxy', 'pulsar', 'approach']));
    expect(ids('s06')).toEqual(expect.arrayContaining(['canvas', 'world', 'sphere.film']));
  });
  it('keeps the lab\'s engine for a scene beside the film, parked, with its artifacts', () => {
    const engineOf = (id: string) => spec.scenes.find((s) => s.id === id)!.layers.filter((l) => l.generator);
    expect(engineOf('s01')).toEqual([]);
    expect(engineOf('s02')).toEqual([]);
    const want: Record<string, string> = { s03: 'sphere', s04: 'sphere', s05: 'sphere', s06: 'sphere', s07: 'island', s08: 'pickup', s09: 'pickup', s10: 'comic-flip', s11: 'papyrus', s12: 'city' };
    for (const [id, generator] of Object.entries(want)) {
      expect(engineOf(id).map((l) => [l.generator, l.parked]), id).toEqual([[generator, true]]);
    }
  });
  it('plays the published music bed under the whole film, with its measured peaks', () => {
    expect(spec.bed).toMatchObject({ src: 'https://media.masia.to/landing-audio/fx/story-bed.v21.mp3', gainDb: -0.92 });
    const bed = audioTimeline(spec, 'en').tracks.find((t) => t.kind === 'bed')!.clips;
    expect(bed).toHaveLength(1);
    expect(bed[0]).toMatchObject({ startMs: 0, endMs: 268_484, peaks: spec.bed!.peaks, sha256: spec.bed!.sha256 });
    const peaks = JSON.parse(readFileSync(new URL(`../examples/${spec.bed!.peaks}`, import.meta.url), 'utf8'));
    expect(peaks).toMatchObject({ format: 'mml-peaks/1', sha256: spec.bed!.sha256 });
    expect(peaks.durMs).toBeGreaterThanOrEqual(268_484);
  });
  it('points every artifact at a file in the repo (its sha256 and size when it gives them) or at a public https URL', () => {
    for (const s of spec.scenes) {
      for (const a of s.artifacts ?? []) {
        if (/^https:\/\//.test(a.src)) continue;
        const path = new URL(`../examples/${a.src}`, import.meta.url);
        expect(existsSync(path), `${s.id} ${a.id}: ${a.src}`).toBe(true);
        if (a.sha256) {
          const bytes = readFileSync(path);
          expect({ sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }, `${s.id} ${a.id}`).toEqual({ sha256: a.sha256, bytes: a.bytes });
        }
      }
    }
  });
  it('voices every scene in English and Ukrainian, and in German where the German file reads the scene, from one file a scene', () => {
    expect(spec.languages).toEqual(['en', 'uk', 'de']);
    const voiced = (lang: string) => audioTimeline(spec, lang).tracks.find((t) => t.kind === 'voice')!.clips;
    for (const lang of ['en', 'uk']) {
      const clips = voiced(lang);
      expect(clips.map((c) => c.sceneId), lang).toEqual(spec.scenes.map((s) => s.id));
      for (const c of clips) {
        expect(c.scope, `${lang} ${c.sceneId}`).toBe('scene');
        expect(c.stale, `${lang} ${c.sceneId}`).toBeUndefined();
        expect(c.src, `${lang} ${c.sceneId}`).toMatch(/^https:\/\/media\.masia\.to\/landing-audio\/(en|ua)\//);
        expect(c.marks?.length, `${lang} ${c.sceneId}`).toBe(spec.scenes.find((s) => s.id === c.sceneId)!.sentences.length);
      }
    }
    expect(voiced('de').map((c) => c.sceneId)).toEqual(spec.scenes.map((s) => s.id).filter((id) => !NO_GERMAN.includes(id)));
    // every sentence has its words in each language its scene is voiced in
    for (const s of spec.scenes) for (const x of s.sentences) for (const lang of Object.keys(s.voice ?? {})) expect(x.text[lang]?.trim(), `${x.id} ${lang}`).toBeTruthy();
  });
  it('fits each take in its scene and pause, but the one published file that is longer (uk s11)', () => {
    const over = ['en', 'uk', 'de'].flatMap((lang) => sceneSounds(spec, lang).filter((s) => s.state !== 'ok').map((s) => `${lang} ${s.sceneId} ${s.state}`));
    expect(over).toEqual(['uk s11 too-long']);
  });
  it('keeps each take\'s waveform peaks in the repo, measured from that very file (its sha256)', () => {
    for (const s of spec.scenes) {
      for (const a of (s.artifacts ?? []).filter((x) => x.kind === 'audio')) {
        expect(a.peaks, `${s.id} ${a.id}`).toBeDefined();
        const peaks = JSON.parse(readFileSync(new URL(`../examples/${a.peaks}`, import.meta.url), 'utf8'));
        expect(peaks, `${s.id} ${a.id}`).toMatchObject({ format: 'mml-peaks/1', sha256: a.sha256 });
        expect(peaks.min.length, `${s.id} ${a.id}`).toBe(peaks.max.length);
      }
    }
  });
  it('carries the artifacts.json of the engine package a scene uses, as it is, after the published files', () => {
    const pkgOf: Record<string, string> = { sphere: 'sphere', island: 'island', pickup: 'pickup', 'comic-flip': 'comic-flip', papyrus: 'papyrus', city: 'city' };
    for (const s of spec.scenes) {
      const pkg = s.layers.map((l) => pkgOf[l.generator ?? '']).find(Boolean);
      if (!pkg) continue;
      const listed = JSON.parse(readFileSync(new URL(`../../${pkg}/artifacts.json`, import.meta.url), 'utf8'));
      const all = s.artifacts ?? [];
      const at = all.findIndex((a) => a.id === listed[0].id);
      expect(at, `${s.id} (${pkg})`).toBeGreaterThan(0);
      expect(all.slice(0, at).every((a) => a.id.startsWith('pub.') || a.id.startsWith('lips.')), `${s.id}: the published files come first`).toBe(true);
      expect(all.slice(at, at + listed.length), `${s.id} (${pkg})`).toEqual(listed);
    }
  });
  it('resolves film time to the right scene, the pause and the transition', () => {
    expect(resolveTime(spec, 0)!.sceneId).toBe('s01');
    const r = resolveTime(spec, 11_220 + 100)!;
    expect(r).toMatchObject({ sceneId: 's02', localMs: 100 });
    expect(r.transition).toMatchObject({ kind: 'crossfade', fromSceneId: 's01' });
    expect(resolveTime(spec, 268_483)).toMatchObject({ sceneId: 's12', inPause: true });
    expect(resolveTime(spec, 268_484)).toBeNull();
  });
  it('is pure ASCII on disk (typographic characters are \\u escapes)', async () => {
    for (const f of ['lore-12.json', 'lore-short.json']) {
      expect(/[^\x00-\x7f]/.test(readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8')), f).toBe(false);
    }
  });
  it('round-trips through the schema', () => {
    expect(FilmSpecSchema.parse(JSON.parse(JSON.stringify(spec)))).toEqual(spec);
    expect(hasErrors(validate(spec))).toBe(false);
  });
});
