// Generates examples/lore-short.json: a 4-scene film that renders with no downloaded media.
// Run: pnpm gen:lore-short
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { totalDurationMs } from '../src/index.ts';
import { assertValid, layer, narrate, roundUp } from './lib.mjs';

const TAIL = 450;

function scene({ id, title, lines, pauseMs = 0, transitionIn, layers, camera, masia }) {
  const n = narrate(id, lines, { lead: 400, gap: 300, cps: 15 });
  const durMs = roundUp(n.endMs + TAIL);
  return {
    id, title, durMs, pauseMs, parked: false,
    sentences: n.sentences,
    layers: layers(durMs, n),
    camera: { keys: camera(durMs) },
    transitionIn,
    ...(masia ? { masia: masia(durMs) } : {}),
    shelf: [],
  };
}

const scenes = [
  scene({
    id: 's01', title: 'Far out',
    lines: ["Toots! I'm Masia.", 'Cosmic fluffball, traveler, and not the best pilot in the galaxy.'],
    transitionIn: { kind: 'cut', ms: 0 },
    layers: (d) => [
      layer({ id: 'sky', kind: 'procedural', generator: 'gradient', params: { from: '#04051a', to: '#241a5c', angleDeg: 180 }, startMs: 0, endMs: d, z: 8 }),
      layer({ id: 'stars-far', kind: 'procedural', generator: 'starfield', params: { count: 500, seed: 11, twinkle: 0.4, drift: 0.004 }, startMs: 0, endMs: d, z: 4 }),
      layer({ id: 'stars-near', kind: 'procedural', generator: 'starfield', params: { count: 90, seed: 12, twinkle: 0.2, drift: 0.02, color: '#cfe3ff' }, startMs: 0, endMs: d, z: 0.5, blend: 'screen' }),
      layer({ id: 'title', kind: 'text', startMs: 600, endMs: d - 800, z: 0, text: { value: { en: 'Masia' }, style: 'title' } }),
    ],
    camera: (d) => [
      { tMs: 0, x: 0, y: 0, zoom: 1, ease: 'inOutSine' },
      { tMs: d, x: 0.02, y: -0.01, zoom: 1.18 },
    ],
  }),
  scene({
    id: 's02', title: 'Left turns',
    lines: ['I am deeply afraid of left turns on cosmic highways.', 'Perfectly reasonable strategy, by the way.'],
    transitionIn: { kind: 'crossfade', ms: 800 },
    layers: (d) => [
      layer({ id: 'sky', kind: 'procedural', generator: 'gradient', params: { from: '#0a0d33', to: '#3a1d5e', angleDeg: 180 }, startMs: 0, endMs: d, z: 8 }),
      layer({ id: 'stars', kind: 'procedural', generator: 'starfield', params: { count: 350, seed: 21, twinkle: 0.3, drift: 0.01 }, startMs: 0, endMs: d, z: 4 }),
      layer({ id: 'highway', kind: 'procedural', generator: 'traffic', params: { count: 70, lanes: 6, seed: 5, speed: 0.12, color: '#ffd27a', radius: 0.005, top: 0.4, bottom: 0.72 }, startMs: 0, endMs: d, z: 1 }),
      layer({ id: 'caption', kind: 'text', startMs: 900, endMs: d - 500, z: 0, text: { value: { en: 'left turn: no' }, style: 'caption' } }),
    ],
    camera: (d) => [
      { tMs: 0, x: -0.08, y: 0, zoom: 1.05, ease: 'inOutSine' },
      { tMs: d, x: 0.08, y: 0, zoom: 1.05 },
    ],
  }),
  scene({
    id: 's03', title: 'Bam',
    lines: ['Ah, right, where was I.', 'I was gazing at the stars, and then bam: something distracted me.'],
    pauseMs: 300,
    transitionIn: { kind: 'dip', ms: 700 },
    layers: (d) => [
      layer({ id: 'sky', kind: 'procedural', generator: 'gradient', params: { from: '#0b1030', to: '#d8704a', angleDeg: 180 }, startMs: 0, endMs: d, z: 8 }),
      layer({ id: 'stars', kind: 'procedural', generator: 'starfield', params: { count: 260, seed: 31, twinkle: 0.5, drift: 0.0 }, startMs: 0, endMs: d, z: 4 }),
      layer({ id: 'fall', kind: 'procedural', generator: 'traffic', params: { count: 24, lanes: 3, seed: 9, speed: 0.4, color: '#ffffff', radius: 0.004, top: 0.2, bottom: 0.5 }, startMs: 1500, endMs: d, z: 0.8, opacity: 0.8 }),
    ],
    camera: (d) => [
      { tMs: 0, x: 0, y: 0, zoom: 1, ease: 'outCubic' },
      { tMs: Math.round(d * 0.7), x: 0.03, y: 0.04, zoom: 1.45 },
      { tMs: d, x: 0.03, y: 0.04, zoom: 1.5 },
    ],
  }),
  scene({
    id: 's04', title: 'Island',
    lines: ['I found myself on Earth after a little mishap with my tiny airplane.', 'I catapulted on to your planet.'],
    transitionIn: { kind: 'crossfade', ms: 600 },
    layers: (d) => [
      layer({ id: 'sky', kind: 'procedural', generator: 'gradient', params: { from: '#14305a', to: '#e8b07a', angleDeg: 180 }, startMs: 0, endMs: d, z: 8 }),
      layer({ id: 'stars', kind: 'procedural', generator: 'starfield', params: { count: 160, seed: 41, twinkle: 0.2, drift: 0.005 }, startMs: 0, endMs: Math.round(d * 0.6), z: 5, opacity: 0.6 }),
      layer({ id: 'island', kind: 'procedural', generator: 'gosper', params: { order: 3, cx: 0.5, cy: 0.6, size: 0.55, stroke: '#9fe3c0', width: 2.5, fill: '#1f5a4a', drawOnMs: 3500 }, startMs: 300, endMs: d, z: 0 }),
      layer({ id: 'boats', kind: 'procedural', generator: 'traffic', params: { count: 30, lanes: 4, seed: 3, speed: 0.05, color: '#ffffff', radius: 0.004, top: 0.72, bottom: 0.9 }, startMs: 0, endMs: d, z: -0.2 }),
      layer({ id: 'caption', kind: 'text', startMs: 800, endMs: d - 400, z: 0, text: { value: { en: 'Earth' }, style: 'caption' } }),
    ],
    camera: (d) => [
      { tMs: 0, x: -0.06, y: 0.02, zoom: 1.25, ease: 'inOutSine' },
      { tMs: d, x: 0.04, y: 0, zoom: 1 },
    ],
    masia: (d) => ({ startMs: 1200, endMs: d - 400, seat: { x: 0.82, y: 0.7, scale: 0.28, tiltDeg: -6 }, porthole: false }),
  }),
];

const spec = {
  version: 1,
  title: 'Lore, short cut',
  fps: 30,
  size: { w: 1280, h: 720 },
  languages: ['en'],
  scenes,
  draft: { version: 0 },
};

const { warnings } = assertValid(spec);
const out = fileURLToPath(new URL('../examples/lore-short.json', import.meta.url));
writeFileSync(out, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`lore-short: ${scenes.length} scenes, ${(totalDurationMs(spec) / 1000).toFixed(1)} s, ${warnings.length} warnings -> examples/lore-short.json`);
