import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FilmSpecSchema, audioTimeline, hasErrors, highwayAt, highwayBoltFrom, highwayTimes, highwayWithStopLine, makeHighway, sceneSounds, sceneSpans, totalDurationMs, validate, resolveTime, type HighwayLanes, type HighwayMarkings, type HighwayPlay, type Layer, type LayerPlaceKey } from '../src/index.ts';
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
  const ASPECT = 16 / 9;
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
        if (l.generator === 'highway') continue; // the film's road paint and bolt light on scene 2 (below)
        expect(['image', 'video'], `${s.id} ${l.id}`).toContain(l.kind);
        expect(l.src, `${s.id} ${l.id}`).toMatch(/^https:\/\/media\.masia\.to\/landing-video\/story\//);
        expect(s.artifacts?.some((a) => a.src === l.src), `${s.id} ${l.id} is an artifact of its scene`).toBe(true);
      }
      // nothing the lab makes up is drawn over the film: no generator plays but the highway's paint and light on scene 2 (the film's
      // own painter, ported), and the placeholder Masia is gone
      expect(playing.filter((l) => l.generator).map((l) => `${l.generator}:${l.id}`), s.id).toEqual(s.id === 's02' ? ['highway:marks', 'highway:bolt'] : []);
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
  it('shows Masia live where the film has her: a window onto the published cut around her seat, scenes 1, 5, 6, 9, 10 and 11', () => {
    const CUT = 'https://media.masia.to/landing-video/story/cut-en.2026-11-21c.540p.mp4';
    // her span on each page (the page's live slices, checked on the cut)
    const want: Record<string, [number, number]> = { s01: [0, 4650], s05: [12870, 18160], s06: [0, 25420], s09: [11200, 20260], s10: [0, 24860], s11: [0, 6860] };
    const spans = sceneSpans(spec);
    spec.scenes.forEach((s, i) => {
      const m = s.layers.filter((l) => l.id === 'masia');
      if (!want[s.id]) { expect(m, s.id).toEqual([]); return; }
      expect(m, s.id).toHaveLength(1);
      const l = m[0]!;
      expect([l.startMs, l.endMs], s.id).toEqual(want[s.id]);
      // the cut at the page's own moment: where the page starts in the cut plus where she comes in
      expect(l, s.id).toMatchObject({ kind: 'video', src: CUT, opacity: 1, video: { rate: 1, inMs: spans[i]!.startMs + l.startMs }, audio: { muted: true } });
      expect(l.parked, s.id).toBeFalsy();
      expect(l.mask?.src, s.id).toBeUndefined();
      expect(l.mask?.circle?.r, s.id).toBeGreaterThan(0.1);
      expect(l.mask?.circle?.r, s.id).toBeLessThan(0.4);
      // over the film's pictures: the last layer that plays
      expect(s.layers.filter((x) => !x.parked).at(-1)?.id, s.id).toBe('masia');
      expect(s.artifacts?.find((a) => a.id === 'pub.cut')?.src, s.id).toBe(CUT);
    });
  });
  it('draws the eject sphere of scene 4 solid: the clip keyed on black and kept whole by its mask, at full opacity all through', () => {
    const s04 = spec.scenes.find((s) => s.id === 's04')!;
    const model = s04.layers.find((l) => l.id === 'model')!;
    expect(model).toMatchObject({ kind: 'video', key: 'luma', opacity: 1, startMs: 0, endMs: s04.durMs });
    expect(model.mask?.src).toMatch(/^https:\/\/media\.masia\.to\/landing-video\/story\/scene\/[0-9a-f]+\.png$/);
    expect(s04.artifacts?.some((a) => a.src === model.mask?.src)).toBe(true);
    expect(model.blend).toBeUndefined();
    expect(model.parked).toBeFalsy();
    expect(model.fadeInMs ?? 0).toBe(0);
    expect(model.fadeOutMs ?? 0).toBe(0);
    expect((model.placeKeys ?? []).every((k) => (k.opacity ?? 1) === 1)).toBe(true);
    // a picture the film cuts out by its brightness is keyed, never laid on with a screen blend (that is what made it see-through)
    for (const s of spec.scenes) for (const l of s.layers) expect(l.blend, `${s.id} ${l.id}`).not.toBe('screen');
  });
  it('drives the highway of scene 2 as the film does: the road and its paint, her ball and the others on the film\'s lanes, her bolt', () => {
    const s02 = spec.scenes.find((s) => s.id === 's02')!;
    const pub = JSON.parse(readFileSync(new URL('../scripts/lore-12-published.json', import.meta.url), 'utf8')).scenes[1].highway as {
      lanes: HighwayLanes; markings: HighwayMarkings; play: HighwayPlay; size: { w: number; h: number }; sprites: { url: string; w: number; h: number }[];
    };
    const h = makeHighway({ ...pub.play, otherSprites: pub.sprites.length - 1 }, highwayWithStopLine(pub.lanes, pub.markings, pub.play.masiaScale ?? 1));
    const playing = s02.layers.filter((l) => !l.parked);
    const ids = playing.map((l) => l.id);
    const get = (id: string): Layer => playing.find((l) => l.id === id)!;
    // the stack: the road, its paint, the balls, the light of the bolt on top
    const balls = ids.filter((id) => id.startsWith('ship-') || id.startsWith('masia-ball'));
    expect(ids.indexOf('road')).toBeLessThan(ids.indexOf('marks'));
    for (const id of balls) expect(ids.indexOf(id), id).toBeGreaterThan(ids.indexOf('marks'));
    expect(ids.at(-1)).toBe('bolt');
    // where the road picture lies: the paint and the bolt are laid with it
    const marks = get('marks').params as Record<string, number | string>;
    const bolt = get('bolt').params as Record<string, number | string>;
    const road = { k: Number(marks.k), left0: Number(marks.left0), left1: Number(marks.left1), top: Number(marks.top), spanMs: Number(marks.spanMs) };
    for (const key of ['k', 'left0', 'left1', 'top', 'spanMs'] as const) expect(bolt[key], key).toBe(marks[key]);
    const toFrame = (x: number, y: number, t: number): [number, number] => [(road.left0 + ((road.left1 - road.left0) * t) / road.spanMs + x * road.k) / ASPECT, road.top + y * road.k];
    const roadKeys = get('road').placeKeys!;
    for (const k of roadKeys) {
      const [cx, cy] = toFrame(pub.size.w / 2, pub.size.h / 2, k.tMs);
      expect(k.cx).toBeCloseTo(cx, 4);
      expect(k.cy).toBeCloseTo(cy, 4);
      expect(k.h).toBeCloseTo(pub.size.h * road.k, 4);
    }
    // the paint is the film's: its perspective, stop line, arrows and triangle
    const m = pub.markings;
    expect(marks).toMatchObject({ part: 'marks', focal: m.focal, vanishY: m.vanishY, laneK: m.laneK, axisX0: m.axis.x0, axisK: m.axis.k, axisY0: m.axis.y0, stopY: m.stopMineY, line: m.lineThickness, arrowLength: m.arrowLength, arrowFromLine: m.arrowFromLine, yieldFromLine: m.yieldFromLine, yieldW: m.yieldSize.w, yieldL: m.yieldSize.l });
    // her ball: at every key, where the jam puts her
    const ball = get('masia-ball');
    expect(ball.src).toBe(pub.sprites[0]!.url);
    const times = highwayTimes(h);
    expect(ball.startMs).toBe(0);
    expect(ball.endMs).toBeLessThanOrEqual(Math.ceil(times.boltEndMs));
    expect(ball.placeKeys!.length).toBeGreaterThan(10);
    for (const k of ball.placeKeys as LayerPlaceKey[]) {
      const t = ball.startMs + k.tMs;
      const her = highwayAt(h, t)[0]!;
      const [cx, cy] = toFrame(her.x, her.y, t);
      expect(Math.abs(k.cx - cx), `${t} ms`).toBeLessThan(3e-4);
      expect(Math.abs(k.cy - cy), `${t} ms`).toBeLessThan(3e-4);
      expect(Math.abs(k.h - her.d * road.k * (pub.sprites[0]!.h / pub.sprites[0]!.w)), `${t} ms`).toBeLessThan(3e-4);
    }
    // the bolt leaves from where she stands at take-off, the size she is there
    const from = highwayBoltFrom(h);
    expect(get('bolt').startMs).toBe(Math.floor(times.boltMs));
    expect(bolt).toMatchObject({ part: 'bolt', timeOffsetMs: Math.floor(times.boltMs), boltMs: times.boltMs, boltEndMs: times.boltEndMs, resumeMs: times.resumeMs });
    expect(Number(bolt.fromX)).toBeCloseTo(from.x, 2);
    expect(Number(bolt.fromY)).toBeCloseTo(from.y, 2);
    // every oncoming ship that comes into view has its layer; the others on our side: two ahead of her, three behind, the right lane
    const seen = new Set<string>();
    for (let t = 0; t < s02.durMs; t += 1000 / 30) for (const a of highwayAt(h, t)) if (a.kind === 'other' && a.lane.startsWith('oncoming') && a.opacity >= 0.02) seen.add(`ship-${a.id}`);
    const oncoming = new Set(balls.filter((id) => /^ship-(in|out)-/.test(id)).map((id) => id.replace(/\.\d+$/, '')));
    expect([...oncoming].sort()).toEqual([...seen].sort());
    expect(oncoming.size).toBeGreaterThanOrEqual(40);
    expect(balls).toEqual(expect.arrayContaining(['ship-ahead-0', 'ship-ahead-1', 'ship-behind-0', 'ship-behind-1', 'ship-behind-2', 'ship-right-0']));
  });
  it('keeps the lab\'s engine for a scene beside the film, parked, with its artifacts', () => {
    const engineOf = (id: string) => spec.scenes.find((s) => s.id === id)!.layers.filter((l) => l.generator);
    expect(engineOf('s01')).toEqual([]);
    expect(engineOf('s02').filter((l) => l.generator !== 'highway')).toEqual([]);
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
