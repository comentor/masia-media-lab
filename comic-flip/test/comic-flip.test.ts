import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodePng } from '@masia-media-lab/gen';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ArtifactListSchema, FILM_FILE } from '../src/artifacts.ts';
import {
  COMIC_FLIP_DEFAULTS,
  ComicFlipParamsSchema,
  comicFlipState,
  findWord,
  islandAt,
  insidePolygon,
  islandCentre,
  lastFrameSec,
  lattice,
  panelParams,
  parseComicFlipParams,
  parseLayout,
  piecesMask,
  prepareComicFlip,
  renderComicFlip,
  PANEL_IDS,
  type ComicFlipInputs,
  type ComicFlipParamsInput,
  type Rgba,
  withPlayingLang,
} from '../src/index.ts';

const PKG = resolve(import.meta.dirname, '..');
const ROOT = resolve(PKG, '..');
const media = (f: string): string => join(PKG, 'media', f);
const png = (f: string): Rgba => decodePng(new Uint8Array(readFileSync(media(f))));
const json = (f: string): unknown => JSON.parse(readFileSync(media(f), 'utf8'));
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

const layout = parseLayout(json('layout.json'));
const inputs: ComicFlipInputs = {
  images: Object.fromEntries([
    ['page-before', png('page-before.png')],
    ...layout.panels.flatMap((p) => [[p.before, png(`${p.before}.png`)], [p.after, png(`${p.after}.png`)]]),
  ]),
  json: { layout, 'words-en': json('words-en.json'), 'words-uk': json('words-uk.json'), 'words-de': json('words-de.json') },
};
const DUR = { en: 24_860, uk: 25_060, de: 22_121 } as const;
const prepared = {
  en: prepareComicFlip(inputs, {}),
  uk: prepareComicFlip(inputs, { lang: 'uk', durMs: DUR.uk }),
  de: prepareComicFlip(inputs, { lang: 'de', durMs: DUR.de }),
};

describe('params', () => {
  it('the defaults are the film: English, seven panels on, 600 ms wave, 260 ms turn', () => {
    expect(COMIC_FLIP_DEFAULTS.lang).toBe('en');
    expect(COMIC_FLIP_DEFAULTS.durMs).toBe(24_860);
    expect(COMIC_FLIP_DEFAULTS['wave.ms']).toBe(600);
    expect(COMIC_FLIP_DEFAULTS['wave.flipMs']).toBe(260);
    for (const id of PANEL_IDS) expect(panelParams(COMIC_FLIP_DEFAULTS, id).on).toBe(true);
  });
  it('a layer without lang flips on the language the film plays in; its own lang wins, and a language with no table keeps en', () => {
    expect(withPlayingLang({}, 'uk')).toEqual({ lang: 'uk' });
    expect(prepareComicFlip(inputs, withPlayingLang({ durMs: DUR.de }, 'de')).params.lang).toBe('de');
    expect(withPlayingLang({ lang: 'de' }, 'uk')).toEqual({ lang: 'de' });
    expect(parseComicFlipParams(withPlayingLang({}, 'fr')).lang).toBe('en');
    expect(parseComicFlipParams(withPlayingLang({}, undefined)).lang).toBe('en');
  });
  it('refuses a language it has no word table for', () => {
    expect(() => parseComicFlipParams({ lang: 'fr' })).toThrow();
    expect(() => parseComicFlipParams({ 's1.word.fr': 'plans' })).toThrow();
  });
  it('refuses unknown keys, wrong types and values out of range', () => {
    expect(() => parseComicFlipParams({ 'wave.speed': 2 })).toThrow();
    expect(() => parseComicFlipParams({ 'wave.ms': '600' })).toThrow();
    expect(() => parseComicFlipParams({ 'lattice.sidePx': 5 })).toThrow();
    expect(() => parseComicFlipParams({ 'flip.edgeColor': 'white' })).toThrow();
  });
  it('every value is a number, a string or a boolean (Layer.params is flat)', () => {
    for (const v of Object.values(COMIC_FLIP_DEFAULTS)) expect(['number', 'string', 'boolean']).toContain(typeof v);
  });
  it('puts every knob under a group an editor shows, with ms and px as units', () => {
    const js = z.toJSONSchema(ComicFlipParamsSchema, { io: 'input' }) as { properties: Record<string, { group?: string; unit?: string }> };
    for (const [k, v] of Object.entries(js.properties)) {
      expect(v.group, k).toBeTruthy();
      expect(v.group, k).not.toBe('Other');
    }
    expect(js.properties['durMs']).toMatchObject({ group: 'Scene', unit: 'ms' });
    expect(js.properties['wave.ms']).toMatchObject({ group: 'Wave', unit: 'ms' });
    expect(js.properties['lattice.sidePx']).toMatchObject({ group: 'Lattice', unit: 'px' });
    expect(js.properties['s3.nth']).toMatchObject({ group: 'Panel 3' });
    expect(js.properties['words.en']).toMatchObject({ group: 'Artifacts' });
  });
});

describe('lattice', () => {
  const L = lattice({ sidePx: 110, cx: 960, cy: 540, mirror: false });
  it('puts the island at T = 0 on the lattice centre', () => {
    expect(islandAt(L, 960, 540)).toEqual([0, 0]);
  });
  it('assigns a point to the island whose outline holds it', () => {
    let checked = 0;
    for (let y = 300; y < 800; y += 37) {
      for (let x = 600; x < 1300; x += 41) {
        const t = islandAt(L, x, y);
        const [cx, cy] = islandCentre(L, t);
        const pts = L.outline.map(([px, py]) => [cx + px, cy + py] as const);
        expect(insidePolygon(pts, x, y)).toBe(true);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(200);
  });
});

describe('time', () => {
  it('the same t gives the same bytes twice', () => {
    for (const t of [0, 9.0, 10.7, 13.81, 24.859]) {
      const a = sha(new Uint8Array(renderComicFlip(prepared.en, t).data.buffer));
      const b = sha(new Uint8Array(renderComicFlip(prepared.en, t).data.buffer));
      expect(a).toBe(b);
    }
  });
  it('a fresh preparation draws the same bytes as the first one', () => {
    const again = prepareComicFlip(inputs, {});
    expect(sha(new Uint8Array(renderComicFlip(again, 12.6).data.buffer))).toBe(sha(new Uint8Array(renderComicFlip(prepared.en, 12.6).data.buffer)));
  });
  for (const lang of ['en', 'uk', 'de'] as const) {
    it(`${lang}: no piece of a panel turns before the panel's word, and every panel lands inside the scene`, () => {
      const prep = prepared[lang];
      expect(prep.panels).toHaveLength(7);
      for (const P of prep.panels) {
        const starts = P.pieces.filter((pc) => pc.alive).map((pc) => pc.startMs as number);
        expect(starts.length).toBeGreaterThan(0);
        expect(Math.min(...starts)).toBeGreaterThanOrEqual(P.word.atMs);
        expect(P.endMs).toBeLessThanOrEqual(DUR[lang]);
        const before = comicFlipState(prep, (P.word.atMs - 1) / 1000).panels.find((s) => s.id === P.id);
        expect(before?.started).toBe(0);
        const after = comicFlipState(prep, P.endMs / 1000).panels.find((s) => s.id === P.id);
        expect(after?.done).toBe(after?.live);
      }
    });
  }
  it('the English panels flip on close, chaos, plans, texts, stories, solutions, disaster', () => {
    const order = [...prepared.en.panels].sort((a, b) => a.startMs - b.startMs).map((P) => P.word.want);
    expect(order).toEqual(['close', 'chaos', 'plans', 'texts', 'stories', 'solutions', 'disaster']);
  });
  it('a word that is not in the narration is an error that names it', () => {
    expect(() => prepareComicFlip(inputs, { 's1.word.en': 'bananas' })).toThrow(/bananas/);
    expect(() => findWord({ words: [{ text: 'Texts,', startMs: 1, endMs: 2 }] }, 'texts', 2, { maxEdits: 1, editsFromLen: 5 })).toThrow();
  });
});

describe('pixels', () => {
  const W = 1920;
  const inWindow = (x: number, y: number): boolean => layout.panels.some((p) => x >= p.window.x && x < p.window.x + p.window.w && y >= p.window.y && y < p.window.y + p.window.h);
  it('frame 0 is the page with the panels before', () => {
    const f = renderComicFlip(prepared.en, 0);
    const before = inputs.images['before-s4'] as Rgba;
    const w = layout.panels[3]!.window;
    for (const [x, y] of [[5, 5], [100, 200], [w.w - 1, w.h - 1]] as const) {
      const o = ((w.y + y) * W + w.x + x) * 4;
      const b = (y * w.w + x) * 4;
      expect([f.data[o], f.data[o + 1], f.data[o + 2]]).toEqual([before.data[b], before.data[b + 1], before.data[b + 2]]);
    }
  });
  it('outside the panel windows nothing ever moves (frames, gutters, Masia)', () => {
    const base = renderComicFlip(prepared.en, 0);
    for (const t of [9.1, 10.9, 12.3, 15.9, 24.8]) {
      const f = renderComicFlip(prepared.en, t);
      let moved = 0;
      for (let y = 0; y < 1080; y += 3) {
        for (let x = 0; x < W; x += 3) {
          if (inWindow(x, y)) continue;
          const o = (y * W + x) * 4;
          if (f.data[o] !== base.data[o] || f.data[o + 1] !== base.data[o + 1] || f.data[o + 2] !== base.data[o + 2]) moved += 1;
        }
      }
      expect(moved).toBe(0);
    }
  });
  it('on the last frame every turning piece shows its "after"', () => {
    const f = renderComicFlip(prepared.en, lastFrameSec(prepared.en));
    for (const P of prepared.en.panels) {
      let checked = 0;
      for (let y = 0; y < P.window.h; y += 7) {
        for (let x = 0; x < P.window.w; x += 7) {
          const pc = P.pieces[P.ids[y * P.window.w + x] as number]!;
          if (!pc.alive) continue;
          const o = ((P.window.y + y) * W + P.window.x + x) * 4;
          const a = (y * P.window.w + x) * 4;
          expect(f.data[o]).toBe(P.after.data[a]);
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(50);
    }
  });
  it('a turned-off panel stays as it was', () => {
    const off = prepareComicFlip(inputs, { 's4.on': false } satisfies ComicFlipParamsInput);
    const f = renderComicFlip(off, 24.8);
    const f0 = renderComicFlip(off, 0);
    const w = layout.panels[3]!.window;
    const o = ((w.y + 100) * W + w.x + 100) * 4;
    expect(f.data.subarray(o, o + 4)).toEqual(f0.data.subarray(o, o + 4));
    expect(off.panels.map((P) => P.id)).not.toContain('s4');
  });
});

describe('artifacts', () => {
  const list = ArtifactListSchema.parse(JSON.parse(readFileSync(join(PKG, 'artifacts.json'), 'utf8')));
  const film = resolve(ROOT, FILM_FILE, '..');
  it('every local file is there with its size and sha256', () => {
    for (const a of list.filter((x) => !x.src.startsWith('http') && x.kind !== 'engine')) {
      const p = resolve(film, a.src);
      expect(existsSync(p), a.src).toBe(true);
      const b = new Uint8Array(readFileSync(p));
      expect(a.bytes).toBe(b.length);
      expect(a.sha256).toBe(sha(b));
    }
  });
  it('the engine names the artifacts the defaults use', () => {
    const ids = new Set(list.map((a) => a.id));
    const p = COMIC_FLIP_DEFAULTS;
    for (const id of [p.base, p.layout, p['words.en'], p['words.uk'], p['words.de']]) expect(ids.has(id)).toBe(true);
    for (const id of PANEL_IDS) {
      const k = panelParams(p, id);
      expect(ids.has(k.before) && ids.has(k.after)).toBe(true);
    }
  });
  it('the pieces mask is what the default knobs cut', () => {
    const m = piecesMask(prepared.en);
    const file = png('pieces.png');
    expect(sha(new Uint8Array(file.data))).toBe(sha(new Uint8Array(m.data)));
  });
  it('the package media stay under 15 MB', () => {
    const bytes = list.filter((a) => !a.src.startsWith('http')).reduce((s, a) => s + (a.bytes ?? 0), 0);
    expect(bytes).toBeLessThan(15 * 1024 * 1024);
  });
});

// The player draws comic-flip's layers (a peer dependency of the player), so comic-flip must not depend back on it: the cycle made
// pnpm warn on every install and let nested node_modules links run in a loop. The Gosper geometry it tiles with is the spec's.
describe('dependencies', () => {
  const PLAYER = '@masia-media-lab/player';
  it('the package does not name the player', () => {
    const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      expect(Object.keys(pkg[field] ?? {}), field).not.toContain(PLAYER);
    }
  });
  it('no source or script imports the player', () => {
    const files = (dir: string): string[] =>
      readdirSync(join(PKG, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
    const sources = [...files('src'), ...files('scripts'), ...files('viewer')].filter((f) => /\.(ts|mjs|js|html)$/.test(f));
    expect(sources.length).toBeGreaterThan(5);
    for (const f of sources) expect(readFileSync(join(PKG, f), 'utf8'), f).not.toContain(PLAYER);
  });
});
