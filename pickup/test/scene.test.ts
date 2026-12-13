import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FILM_DATA } from '../src/data.ts';
import { drawPickup, type PickupAssets } from '../src/draw.ts';
import { imageIds } from '../src/assets.ts';
import { pickupParams, type PickupParams } from '../src/params.ts';
import { pageMs, pickupFrame, type PickupFrame } from '../src/scene.ts';
import { bindTimeline, resolveRef, wordStartMs } from '../src/timeline.ts';
import { wheelParts } from '../src/wheel.ts';

const P8 = pickupParams({ page: 8 });
const P9 = pickupParams({ page: 9 });
const sha = (b: ArrayBufferView | string) =>
  createHash('sha256').update(typeof b === 'string' ? b : new Uint8Array(b.buffer, b.byteOffset, b.byteLength)).digest('hex');

/** n layer times spread over a page, ends included */
const spread = (p: PickupParams, n: number) => Array.from({ length: n }, (_, i) => (i * pageMs(p)) / (n - 1));

/** lowest opaque row of the near tyre layer under the centre, in px below the centre (sprite px) */
function tyreBottomBelowCentre(): number {
  const parts = wheelParts();
  const L = parts.near.tire;
  const c = parts.meta.center;
  let low = -1;
  for (let y = 0; y < L.h; y += 1) if (L.data[(y * L.w + c) * 4 + 3]! >= 128) low = y;
  return low + 1 - (c + 0.5);
}

describe('wheels', () => {
  const below = tyreBottomBelowCentre();
  const check = (p: PickupParams, times: number[]) => {
    let worst = 0;
    for (const t of times) {
      const f = pickupFrame(p, t);
      for (const q of f.wheels) {
        // where the drawer puts the lowest opaque pixel of the tyre
        const bottom = q.y + below * (q.drawR / wheelParts().meta.rOut);
        worst = Math.max(worst, Math.abs(bottom - q.roadY));
      }
    }
    return worst;
  };

  it('stand on the road within 2 px over 96 frames of each page', () => {
    expect(check(P8, spread(P8, 96))).toBeLessThanOrEqual(2);
    expect(check(P9, spread(P9, 96))).toBeLessThanOrEqual(2);
  });

  it('follow a bumpy road within 2 px', () => {
    for (const page of [8, 9]) {
      const p = pickupParams({ page, roadWavePx: 14, roadWaveLenPx: 700 });
      expect(check(p, spread(p, 96))).toBeLessThanOrEqual(2);
    }
  });

  it('turn by the distance driven: angle x radius = path within 0.5 px, frame to frame', () => {
    let prev: PickupFrame | null = null;
    for (const t of spread(P8, 96)) {
      const f = pickupFrame(P8, t);
      const near = f.layers.find((L) => L.id === 'near')!;
      for (const q of f.wheels.filter((w) => !w.far)) {
        expect(Math.abs(q.angle * q.r - f.pathPx)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(near.shiftPx - f.pathPx)).toBeLessThanOrEqual(0.5);
      }
      if (prev) {
        const prevNear = prev.layers.find((L) => L.id === 'near')!;
        const ground = (((prevNear.x - near.x) % near.period) + near.period) % near.period;
        const driven = f.pathPx - prev.pathPx;
        const q0 = prev.wheels.find((w) => !w.far)!;
        const q1 = f.wheels.find((w) => !w.far)!;
        expect(Math.abs((q1.angle - q0.angle) * q1.r - driven)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(ground - (driven % near.period))).toBeLessThanOrEqual(0.5);
      }
      prev = f;
    }
  });

  it('the far wheels turn with the near wheel of their axle', () => {
    const f = pickupFrame(P8, 9000);
    const [farRear, farFront, nearRear, nearFront] = f.wheels;
    expect(farRear!.angle).toBe(nearRear!.angle);
    expect(farFront!.angle).toBe(nearFront!.angle);
  });
});

describe('speed', () => {
  it('scales the path, the street and the wheel angle together', () => {
    const fast = pickupParams({ page: 8, speedPxS: 528 });
    for (const t of [1500, 7000, 20000]) {
      const a = pickupFrame(P8, t);
      const b = pickupFrame(fast, t);
      expect(b.pathPx).toBeCloseTo(2 * a.pathPx, 6);
      for (let i = 0; i < a.layers.length; i += 1) expect(b.layers[i]!.shiftPx).toBeCloseTo(2 * a.layers[i]!.shiftPx, 6);
      for (let i = 0; i < a.wheels.length; i += 1) {
        expect(b.wheels[i]!.angle).toBeCloseTo(2 * a.wheels[i]!.angle, 9);
        if (!b.wheels[i]!.far) expect(Math.abs(b.wheels[i]!.angle * b.wheels[i]!.r - b.pathPx)).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it('stops for the freeze gag and runs on from the same place', () => {
    const tl = bindTimeline(FILM_DATA, P9);
    const F = tl.freeze!;
    expect(F).not.toBeNull();
    const page9 = (T: number) => T - tl.page9AtMs;
    const a = pickupFrame(P9, page9(F.fromMs));
    const b = pickupFrame(P9, page9((F.fromMs + F.toMs) / 2));
    const c = pickupFrame(P9, page9(F.toMs + 400));
    expect(b.pathPx).toBe(a.pathPx);
    expect(c.pathPx - a.pathPx).toBeCloseTo((P9.speedPxS * 400) / 1000, 6);
    const off = pickupFrame(pickupParams({ page: 9, freeze: false }), page9((F.fromMs + F.toMs) / 2));
    expect(off.pathPx).toBeGreaterThan(a.pathPx);
  });
});

describe('words', () => {
  const tl = bindTimeline(FILM_DATA, P9);

  it('every gag starts and ends on a word of the narration', () => {
    for (const a of FILM_DATA.gags.actions) {
      for (const ref of [a.from, a.to].filter((r): r is string => typeof r === 'string')) {
        expect(ref).toMatch(/^(start|end|[89]:end|[89]:\d+(:end)?([+-]\d+)?)$/);
      }
      const b = tl.actions.find((x) => x.id === a.id)!;
      expect(b.fromMs).toBe(resolveRef(a.from, FILM_DATA.words, P9.leadMs));
    }
  });

  it('a strip lands on the start of its word: sliding before it, still on it', () => {
    for (const [i, q] of FILM_DATA.strips.panels.entries()) {
      expect(q.word).toMatch(/^9:\d+$/);
      const at = wordStartMs(q.word, FILM_DATA.words);
      const n = Number(q.word.slice(2));
      expect(at).toBe(tl.page9AtMs + FILM_DATA.words.pages['9'].words[n]!.startMs);
      expect(tl.strips[i]!.atMs).toBe(at);
      const before = pickupFrame(P9, at - tl.page9AtMs - 1).strips[i]!;
      const on = pickupFrame(P9, at - tl.page9AtMs).strips[i]!;
      expect(before.phase).toBe('in');
      expect(Math.abs(before.dx)).toBeGreaterThan(0);
      expect(on.phase).toBe('landed');
      expect(on.dx).toBe(0);
      expect(pickupFrame(P9, at - tl.page9AtMs - P9.stripEnterMs - 1).strips[i]!.phase).toBe('off');
    }
  });

  it('a new cut of the voice moves the strips with it', () => {
    const words = structuredClone(FILM_DATA.words);
    for (const w of words.pages['9'].words) {
      w.startMs += 250;
      w.endMs += 250;
    }
    const tl2 = bindTimeline({ ...FILM_DATA, words }, P9);
    for (let i = 0; i < tl.strips.length; i += 1) expect(tl2.strips[i]!.atMs - tl.strips[i]!.atMs).toBe(250);
  });

  it('the code carries no time of the strips or of the words', () => {
    const times = new Set<number>();
    for (const q of tl.strips) {
      times.add(q.atMs);
      times.add(q.atMs - tl.page9AtMs);
    }
    // word starts of a second and more (below that a literal of the look, such as a 150 ms spring lag, may match by chance)
    for (const page of ['8', '9'] as const) for (const w of FILM_DATA.words.pages[page].words) if (w.startMs >= 1000) times.add(w.startMs);
    for (const file of ['scene.ts', 'timeline.ts', 'draw.ts', 'params.ts']) {
      const src = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
      const literals = [...src.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g)].map((m) => Number(m[0]));
      expect(literals.filter((n) => times.has(n)), file).toEqual([]);
    }
  });

  it('switching a gag off removes it and nothing else', () => {
    const off = pickupParams({ page: 8, gagsOff: 'b5-07' });
    const all = bindTimeline(FILM_DATA, P8).actions.map((a) => a.id);
    const less = bindTimeline(FILM_DATA, off).actions.map((a) => a.id);
    expect(all).toContain('b5-07');
    expect(less).toEqual(all.filter((id) => id !== 'b5-07'));
  });
});

/* a 2D context that records every call: the drawer is deterministic if two runs write the same log */
function recordingCanvas(images: Record<string, { width: number; height: number }>) {
  const log: string[] = [];
  let n = 0;
  const ser = (v: unknown): unknown => {
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.tag === 'string') return o.tag;
      if (o.data instanceof Uint8ClampedArray) return `pixels:${sha(o.data)}`;
    }
    return v;
  };
  const make = (tag: string, width: number, height: number) => {
    const canvas: Record<string, unknown> = { tag, width, height };
    const target: Record<string, unknown> = { canvas };
    const ctx = new Proxy(target, {
      get(_t, k) {
        if (k === 'canvas') return canvas;
        return (...args: unknown[]) => {
          log.push(`${tag}.${String(k)}(${JSON.stringify(args.map(ser))})`);
          if (k === 'createRadialGradient' || k === 'createLinearGradient') {
            const g = `grad${n++}`;
            return { tag: g, addColorStop: (o: number, c: string) => log.push(`${g}.stop(${o},${c})`) };
          }
          if (k === 'createImageData') return { data: new Uint8ClampedArray((args[0] as number) * (args[1] as number) * 4) };
          return undefined;
        };
      },
      set(_t, k, v) {
        log.push(`${tag}.${String(k)}=${JSON.stringify(ser(v))}`);
        return true;
      },
    });
    canvas.getContext = () => ctx;
    return canvas;
  };
  const main = make('main', 960, 540);
  const assets: PickupAssets = {
    images: Object.fromEntries(Object.entries(images).map(([id, im]) => [id, { ...im, tag: id } as never])),
    frames: FILM_DATA.sprites.frames,
    makeCanvas: (w, h) => make(`off${n++}`, w, h) as never,
  };
  return { ctx: main.getContext as () => CanvasRenderingContext2D, assets, log };
}

describe('determinism', () => {
  const images = Object.fromEntries(imageIds(P8).map((id) => [id, { width: 1536, height: 864 }]));

  it('the same t gives the same state', () => {
    for (const p of [P8, P9]) {
      for (const t of spread(p, 12)) expect(JSON.stringify(pickupFrame(p, t))).toBe(JSON.stringify(pickupFrame(p, t)));
    }
  });

  it('the same t gives the same drawing calls, and other times other calls', () => {
    const run = (p: PickupParams, t: number) => {
      const r = recordingCanvas(images);
      drawPickup(r.ctx(), pickupFrame(p, t), r.assets);
      return sha(r.log.join('\n'));
    };
    for (const [p, t] of [[P8, 0], [P8, 9100], [P8, 21500], [P9, 1000], [P9, 15000]] as const) expect(run(p, t)).toBe(run(p, t));
    expect(run(P8, 9100)).not.toBe(run(P8, 9142));
  });

  it('the wheel layers have the same bytes every time', () => {
    const a = wheelParts({ spokes: 6 });
    const b = wheelParts({ spokes: 6, inkPx: 4 });
    expect(sha(a.near.disc.data)).toBe(sha(b.near.disc.data));
    expect(sha(a.near.tire.data)).toBe(sha(b.near.tire.data));
  });
});

describe('frame', () => {
  it('shows the bubble on page 8 and the strips on page 9', () => {
    const tl = bindTimeline(FILM_DATA, P8);
    const born = tl.actions.find((a) => a.kind === 'bubble-empty')!;
    const f8 = pickupFrame(P8, born.fromMs + 2000);
    expect(f8.bubble?.drawn).toBe(true);
    expect(f8.strips.every((s) => !s.on)).toBe(true);
    const f9 = pickupFrame(P9, pageMs(P9) - 1);
    expect(f9.bubble?.drawn ?? false).toBe(false);
    expect(f9.strips.every((s) => s.phase === 'landed')).toBe(true);
    expect(f9.masia.fill).toBe(1);
  });

  it('has a family in both windows at every moment', () => {
    for (const p of [P8, P9]) {
      for (const t of spread(p, 24)) {
        const f = pickupFrame(p, t);
        for (const w of f.panes) expect(w.people.length).toBeGreaterThan(0);
      }
    }
  });
});
