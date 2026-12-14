import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { lastFrameSec as comicLastFrameSec, parseLayout, prepareComicFlip, renderComicFlip, type ComicFlipInputs } from '@masia-media-lab/comic-flip';
import { decodePng } from '@masia-media-lab/gen';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadInputs, PKG } from '../scripts/inputs.ts';
import {
  FILM_FILE,
  GENERATOR_ID,
  PAPYRUS_DEFAULTS,
  PapyrusParamsSchema,
  papyrusState,
  parsePapyrusParams,
  preparePapyrus,
  renderPapyrus,
  stoneFromGlb,
  stoneLayout,
  phraseLetters,
  lastFrameSec,
  type Artifact,
} from '../src/index.ts';

const ROOT = resolve(PKG, '..');
const sha = (b: Uint8Array | Uint8ClampedArray): string => createHash('sha256').update(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)).digest('hex');
const inputs = loadInputs();
const prep = preparePapyrus(inputs, {});

describe('params', () => {
  it('the defaults are the film: English, 27.06 s, the phrase per language', () => {
    expect(PAPYRUS_DEFAULTS.lang).toBe('en');
    expect(PAPYRUS_DEFAULTS.durMs).toBe(27_060);
    expect(PAPYRUS_DEFAULTS['text.en']).toBe('Clear brief');
    expect(PAPYRUS_DEFAULTS['text.uk']).toBe('Чьотке ТЗ');
    expect(PAPYRUS_DEFAULTS['text.de']).toBe('Klares Briefing');
    expect(PAPYRUS_DEFAULTS['settle.lastEndMs']).toBe(25_400);
  });
  it('refuses a language it has no narration for', () => {
    expect(() => parsePapyrusParams({ lang: 'fr' })).toThrow();
    expect(() => parsePapyrusParams({ 'text.fr': 'Brief clair' })).toThrow();
  });
  it('refuses unknown keys, wrong types, values out of range and a sheet that opens inwards', () => {
    expect(() => parsePapyrusParams({ 'papyrus.speed': 2 })).toThrow();
    expect(() => parsePapyrusParams({ 'settle.durMs': '1000' })).toThrow();
    expect(() => parsePapyrusParams({ 'stones.sizeFrac': 3 })).toThrow();
    expect(() => parsePapyrusParams({ 'papyrus.xLeftOpen': 1900 })).toThrow();
    expect(() => parsePapyrusParams({ 'tl.en.spreadToMs': 9000 })).toThrow();
  });
  it('every value is a number, a string or a boolean (Layer.params is flat)', () => {
    for (const v of Object.values(PAPYRUS_DEFAULTS)) expect(['number', 'string', 'boolean']).toContain(typeof v);
  });
  it('puts every knob under a group an editor shows, with its unit where the name or the field says one', () => {
    const js = z.toJSONSchema(PapyrusParamsSchema, { io: 'input', unrepresentable: 'any' }) as { properties: Record<string, { group?: string; unit?: string }> };
    for (const [k, v] of Object.entries(js.properties)) {
      expect(v.group, k).toBeTruthy();
      expect(v.group, k).not.toBe('Other');
    }
    expect(js.properties['durMs']).toMatchObject({ group: 'Scene', unit: 'ms' });
    expect(js.properties['peel.ms']).toMatchObject({ group: 'Peel', unit: 'ms' });
    expect(js.properties['peel.spinRad']).toMatchObject({ group: 'Peel', unit: 'rad' });
    expect(js.properties['letter.fullDeg']).toMatchObject({ group: 'Letters', unit: '°' });
    expect(js.properties['tl.uk.pulseMs']).toMatchObject({ group: 'Moments (uk)', unit: 'ms' });
    expect(js.properties['papyrus.yTop']).toMatchObject({ group: 'Sheet', unit: 'px' });
    expect(js.properties['stone']).toMatchObject({ group: 'Artifacts' });
  });
});

describe('seam with scene 10', () => {
  it('frame 0 is the start frame byte for byte', () => {
    const f = renderPapyrus(prep, 0);
    expect(sha(f.data)).toBe(sha(prep.start.data));
  });
  it('the start frame is the last frame comic-flip draws with the film knobs', () => {
    const C = join(ROOT, 'comic-flip/media');
    const png = (f: string) => decodePng(new Uint8Array(readFileSync(join(C, f))));
    const layout = parseLayout(JSON.parse(readFileSync(join(C, 'layout.json'), 'utf8')));
    const ci: ComicFlipInputs = {
      images: Object.fromEntries([['page-before', png('page-before.png')], ...layout.panels.flatMap((p) => [[p.before, png(`${p.before}.png`)], [p.after, png(`${p.after}.png`)]])]),
      json: { layout, 'words-en': JSON.parse(readFileSync(join(C, 'words-en.json'), 'utf8')) },
    };
    const cp = prepareComicFlip(ci, {});
    const last = renderComicFlip(cp, comicLastFrameSec(cp));
    const zero = renderPapyrus(prep, 0);
    let max = 0;
    for (let i = 0; i < last.data.length; i += 4) for (let c = 0; c < 3; c += 1) max = Math.max(max, Math.abs((last.data[i + c] as number) - (zero.data[i + c] as number)));
    expect(max).toBe(0);
  });
  it('nothing moves before the first piece flies off', () => {
    expect(papyrusState(prep, 0.49).phase).toBe('start');
    expect(sha(renderPapyrus(prep, 0.49).data)).toBe(sha(prep.start.data));
  });
});

describe('time', () => {
  it('the same t gives the same bytes twice', () => {
    for (const t of [1.7, 9.2, 12.4, 18.3, 25.9]) expect(sha(renderPapyrus(prep, t).data)).toBe(sha(renderPapyrus(prep, t).data));
  });
  it('a fresh preparation draws the same bytes as the first one', () => {
    const again = preparePapyrus(inputs, {});
    expect(sha(renderPapyrus(again, 20.5).data)).toBe(sha(renderPapyrus(prep, 20.5).data));
  });
  it('the phases come in the film order', () => {
    const phases = [0, 2, 6.5, 8, 10, 11.5, 15, 26].map((t) => papyrusState(prep, t).phase);
    expect(phases).toEqual(['start', 'reassemble', 'background', 'rollers', 'sheet', 'puzzle', 'stones', 'settled']);
  });
  it('the stones settle one by one, the last on settle.lastEndMs, and stand on their letter face', () => {
    const before = papyrusState(prep, 25.39);
    expect(before.stones.some((s) => !s.rest)).toBe(true);
    const after = papyrusState(prep, 25.4);
    expect(after.stones.every((s) => s.rest)).toBe(true);
    const settles = after.stones.map((s) => s.settleAt);
    expect([...settles].sort((a, b) => a - b)).toEqual(settles);
    for (const f of after.facing) {
      expect(f.face).toBe(0);
      expect(f.share).toBeGreaterThan(0.99);
    }
  });
  it('a settling stone never turns more than 45 degrees in a 25 fps frame', () => {
    for (const [i] of prep.layout.items.entries()) {
      const tS = papyrusState(prep, 22).stones[i]!.settleAt;
      let prev = papyrusState(prep, tS / 1000).stones[i]!.yaw;
      for (let t = tS + 40; t <= tS + 1000; t += 40) {
        const y = papyrusState(prep, t / 1000).stones[i]!.yaw;
        expect(Math.abs(y - prev)).toBeLessThanOrEqual(Math.PI / 4);
        prev = y;
      }
    }
  });
  it('the hallelujah starts when the last letter lands', () => {
    expect(papyrusState(prep, 25.39).hallelujah).toBe(0);
    expect(papyrusState(prep, 26.2).hallelujah).toBeGreaterThan(0.9);
  });
});

describe('stones', () => {
  it('the stone is a convex solid of twelve faces from the GLB', () => {
    const s = stoneFromGlb(inputs.bytes['stone-geometry'] as Uint8Array);
    expect(s.faces).toHaveLength(12);
    expect(s.faces[0]!.n[2]).toBeCloseTo(1, 6);
  });
  it('one stone per letter: English and Ukrainian in one row, German in two', () => {
    expect(prep.layout.items.map((i) => i.ch).join('')).toBe('CLEARBRIEF');
    expect(prep.layout.rows).toBe(1);
    const uk = preparePapyrus(inputs, { lang: 'uk' });
    expect(uk.layout.items.map((i) => i.ch).join('')).toBe('ЧЬОТКЕТЗ');
    const de = preparePapyrus(inputs, { lang: 'de' });
    expect(de.layout.rows).toBe(2);
    expect(de.layout.items).toHaveLength(14);
  });
  it('stone boxes never overlap', () => {
    for (const lang of ['en', 'uk', 'de'] as const) {
      const L = stoneLayout(phraseLetters(PAPYRUS_DEFAULTS[`text.${lang}`], lang), PAPYRUS_DEFAULTS, { w: 1920, h: 1080 });
      for (const a of L.items) for (const b of L.items) if (a !== b) expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(L.size);
    }
  });
  it('a letter the glyph atlas lacks is an error that names it', () => {
    expect(() => preparePapyrus(inputs, { 'text.en': 'Clear brief!' })).toThrow(/"!"/);
  });
  it('the phrase is a knob: another text, other stones', () => {
    const p = preparePapyrus(inputs, { 'text.en': 'Hi there' });
    expect(p.layout.items.map((i) => i.ch).join('')).toBe('HITHERE');
    expect(sha(renderPapyrus(p, 26).data)).not.toBe(sha(renderPapyrus(prep, 26).data));
  });
});

describe('artifacts', () => {
  const list = JSON.parse(readFileSync(join(PKG, 'artifacts.json'), 'utf8')) as Artifact[];
  const film = resolve(ROOT, FILM_FILE, '..');
  it('ids are unique and the engine is listed under its generator id', () => {
    expect(new Set(list.map((a) => a.id)).size).toBe(list.length);
    expect(list.find((a) => a.kind === 'engine')?.id).toBe(GENERATOR_ID);
  });
  it('every local file is there with its size and sha256', () => {
    for (const a of list.filter((x) => !x.src.startsWith('http') && x.kind !== 'engine')) {
      const p = resolve(film, a.src);
      expect(existsSync(p), a.src).toBe(true);
      const b = new Uint8Array(readFileSync(p));
      expect(a.bytes).toBe(b.length);
      expect(a.sha256).toBe(sha(b));
    }
  });
  it('the artifacts the defaults name are listed', () => {
    const ids = new Set(list.map((a) => a.id));
    const p = PAPYRUS_DEFAULTS;
    for (const id of [p.start, p.background, p.sheet, p.glyphs, p.stone, p['words.en'], p['words.uk'], p['words.de'], 'glyph-atlas', 'texts']) expect(ids.has(id), id).toBe(true);
  });
  it('the package media stay under 15 MB', () => {
    expect(list.reduce((s, a) => s + (a.src.startsWith('http') ? 0 : a.bytes ?? 0), 0)).toBeLessThan(15 * 1024 * 1024);
  });
  it('the last frame is inside the scene', () => {
    expect(lastFrameSec(prep)).toBeCloseTo(27.059, 3);
  });
});
