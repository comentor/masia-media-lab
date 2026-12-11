// Generates examples/lore-12.json: the 12-scene structure of the published English cut of the lore film.
// Run: pnpm gen:lore-12   (node >= 22.6 strips the types from ../src on the fly)
//
// What is real: scene count and lengths, the English sentences, and the time each sentence is spoken
// (from the public word alignment of the cut, see lore-12-data.mjs). What is chosen here: scene titles,
// transitions and camera moves. Pictures are stills expected at <repo>/examples/lore-film/media/scene-NN.jpg.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { totalDurationMs } from '../src/index.ts';
import { assertValid, layer } from './lib.mjs';
import { LORE_SCENES } from './lore-12-data.mjs';

const PUBLISHED_TOTAL_MS = 268484;

// Where the cut's aligner collapsed several words into a few milliseconds, a sentence comes out at
// 60-170 characters per second. Give such a sentence the time it needs at a normal pace (17 cps) by growing
// it backwards into the silence before it, then forwards into the silence after it; never into a neighbour.
const IDEAL_CPS = 17;
const COLLAPSED_CPS = 30;
const GUARD_MS = 40;

function repairCollapsed(rows, pageMs) {
  const out = rows.map(([text, startMs, endMs]) => ({ text, startMs, endMs, repaired: false }));
  out.forEach((s, i) => {
    if (s.text.length / ((s.endMs - s.startMs) / 1000) <= COLLAPSED_CPS) return;
    const want = Math.round((s.text.length / IDEAL_CPS) * 1000);
    const floor = i > 0 ? out[i - 1].endMs + GUARD_MS : 0;
    const ceil = i < out.length - 1 ? out[i + 1].startMs - GUARD_MS : pageMs;
    const startMs = Math.max(floor, s.endMs - want);
    const endMs = s.endMs - startMs < want ? Math.min(ceil, startMs + want) : s.endMs;
    if (endMs - startMs > s.endMs - s.startMs) Object.assign(s, { startMs, endMs, repaired: true });
  });
  return out;
}

const pad = (n) => String(n).padStart(2, '0');

// One camera move per scene, in scene order. Each takes the scene length d and returns keys.
const MOVES = [
  (d) => [{ tMs: 0, x: 0, y: 0, zoom: 1, ease: 'inOutSine' }, { tMs: d, x: 0.01, y: -0.01, zoom: 1.12 }],
  (d) => [{ tMs: 0, x: -0.04, y: 0, zoom: 1.08, ease: 'inOutSine' }, { tMs: d, x: 0.04, y: 0, zoom: 1.08 }],
  (d) => [{ tMs: 0, x: 0, y: 0, zoom: 1, ease: 'outCubic' }, { tMs: Math.round(d * 0.7), x: 0.01, y: 0.01, zoom: 1.05 }, { tMs: d, x: 0.02, y: 0.02, zoom: 1.3 }],
  (d) => [{ tMs: 0, x: 0.02, y: 0, zoom: 1.08, ease: 'inOutSine' }, { tMs: d, x: -0.02, y: 0, zoom: 1 }],
  (d) => [{ tMs: 0, x: 0, y: 0, zoom: 1.1, rotDeg: 0, ease: 'inOutSine' }, { tMs: d, x: 0, y: 0, zoom: 1.1, rotDeg: 1.5 }],
  (d) => [{ tMs: 0, x: 0, y: 0, zoom: 1.2, ease: 'outCubic' }, { tMs: d, x: 0, y: 0, zoom: 1 }],
  (d) => [{ tMs: 0, x: 0, y: 0.04, zoom: 1.08, ease: 'inOutSine' }, { tMs: d, x: 0, y: -0.04, zoom: 1.08 }],
  (d) => [{ tMs: 0, x: -0.03, y: 0, zoom: 1.06, ease: 'inOutSine' }, { tMs: d, x: 0.03, y: 0, zoom: 1.06 }],
  (d) => [{ tMs: 0, x: 0, y: 0, zoom: 1, ease: 'inOutSine' }, { tMs: d, x: 0, y: 0, zoom: 1.08 }],
  (d) => [{ tMs: 0, x: 0, y: 0, zoom: 1.08, ease: 'inOutSine' }, { tMs: d, x: 0, y: 0, zoom: 1 }],
  (d) => [{ tMs: 0, x: 0, y: 0, zoom: 1, ease: 'inOutSine' }, { tMs: d, x: 0.01, y: 0.01, zoom: 1.1 }],
  (d) => [{ tMs: 0, x: 0, y: 0, zoom: 1.25, ease: 'outCubic' }, { tMs: d, x: 0, y: 0, zoom: 1 }],
];

// How each scene begins. The first scene fades in from black whatever it says here.
const TRANSITIONS = [
  { kind: 'cut', ms: 0 },
  { kind: 'crossfade', ms: 700 },
  { kind: 'crossfade', ms: 700 },
  { kind: 'dip', ms: 600 },
  { kind: 'crossfade', ms: 900 },
  { kind: 'crossfade', ms: 900 },
  { kind: 'dip', ms: 800 },
  { kind: 'crossfade', ms: 700 },
  { kind: 'crossfade', ms: 900 },
  { kind: 'crossfade', ms: 900 },
  { kind: 'cut', ms: 0 },
  { kind: 'dip', ms: 1200 },
];

let repairs = 0;
const scenes = LORE_SCENES.map((data, k) => {
  const n = k + 1;
  const id = `s${pad(n)}`;
  const d = data.pageMs;
  const rows = repairCollapsed(data.sentences, d);
  repairs += rows.filter((r) => r.repaired).length;
  const last = k === LORE_SCENES.length - 1;
  return {
    id,
    title: data.title,
    durMs: d,
    // The cut is 268484 ms; its twelve pages add up to 268480. The last 4 ms are a held frame.
    pauseMs: last ? PUBLISHED_TOTAL_MS - LORE_SCENES.reduce((sum, s) => sum + s.pageMs, 0) : 0,
    parked: false,
    sentences: rows.map((r, i) => ({ id: `${id}.${i + 1}`, text: { en: r.text }, startMs: r.startMs, endMs: r.endMs })),
    layers: [layer({ id: 'still', kind: 'image', src: `../../examples/lore-film/media/scene-${pad(n)}.jpg`, startMs: 0, endMs: d, z: 0, fit: 'cover' })],
    camera: { keys: MOVES[k](d) },
    transitionIn: TRANSITIONS[k],
    shelf: [],
  };
});

const spec = {
  version: 1,
  title: 'Lore film, English cut',
  fps: 30,
  size: { w: 1920, h: 1080 },
  languages: ['en'],
  scenes,
  draft: { version: 0 },
};

const { warnings } = assertValid(spec);
const total = totalDurationMs(spec);
if (total !== PUBLISHED_TOTAL_MS) throw new Error(`total ${total} ms, expected ${PUBLISHED_TOTAL_MS}`);
// Keep the file pure ASCII: typographic quotes and the dash stay as \u escapes, which JSON.parse turns back into the characters.
const json = JSON.stringify(spec, null, 2).replace(/[^\x00-\x7F]/g, (c) => String.fromCharCode(92) + 'u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
writeFileSync(fileURLToPath(new URL('../examples/lore-12.json', import.meta.url)), `${json}\n`);
console.log(`lore-12: ${scenes.length} scenes, ${(total / 1000).toFixed(3)} s, ${repairs} collapsed sentence(s) repaired, ${warnings.length} warnings -> examples/lore-12.json`);
