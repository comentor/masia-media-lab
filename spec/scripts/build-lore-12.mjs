// Generates examples/lore-12.json: the 12-scene structure of the published English cut of the lore film.
// Run: pnpm gen:lore-12   (node >= 22.6 strips the types from ../src on the fly)
//
// What is real: scene count and lengths, the English sentences, and the time each sentence is spoken
// (from the public word alignment of the cut, see lore-12-data.mjs). What is chosen here: scene titles,
// transitions and camera moves. Pictures are stills expected at <repo>/examples/lore-film/media/scene-NN.jpg.
//
// The voice is the film's narrator as published (lore-12-voice.mjs): one take a scene in English and Ukrainian, and in German where
// the German file reads the scene's text. Each take is an audio artifact at its public https URL (the file is not in this repo,
// see NOTICE) with its waveform peaks at <repo>/examples/lore-film/media/peaks/<lang>-sNN.json. The Ukrainian and German text of
// a sentence is what that file says in the sentence's place (the take's marks).
//
// Each scene is dressed in the layers of the engine that made it (DRESS below), over its still, which stays the bottom layer: an
// engine that cannot draw draws nothing and the still shows. The engine's params are its film values: the sphere's are
// FILM_SCENES of ../../sphere/src/params.ts (read from there, not copied); the island, pickup, comic-flip and papyrus schemas
// default to their scene, so those layers carry only what picks the scene (pickup's page). A scene's artifacts are its engine
// package's artifacts.json as it is; scenes 1 and 2 (the player's own generators) carry their still.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FILM_SCENES } from '../../sphere/src/params.ts';
import { sceneText, textHashOf, totalDurationMs } from '../src/index.ts';
import { assertValid, layer } from './lib.mjs';
import { LORE_SCENES } from './lore-12-data.mjs';
import { LORE_VOICE } from './lore-12-voice.mjs';

const PUBLISHED_TOTAL_MS = 268484;
const LANGUAGES = ['en', 'uk', 'de'];
const LANGUAGE_NAMES = { en: 'English', uk: 'Ukrainian', de: 'German' };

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

const ROOT = new URL('../../', import.meta.url);
/** A package's artifacts.json; every `src` in it is already relative to this film file. */
const artifactsOf = (pkg) => JSON.parse(readFileSync(new URL(`${pkg}/artifacts.json`, ROOT), 'utf8'));
const stillOf = (n) => `examples/lore-film/media/scene-${pad(n)}.jpg`;
/** The still of scene n as an artifact, with its sha256 and size. */
function stillArtifact(n) {
  const bytes = readFileSync(new URL(stillOf(n), ROOT));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { id: 'film-still', kind: 'image', title: `The film's own frame of scene ${n}`, src: `../../${stillOf(n)}`, sha256, bytes: bytes.length };
}

const whole = (d, partial) => layer({ startMs: 0, endMs: d, ...partial });
const sky = (d, from, to) => whole(d, { id: 'sky', kind: 'procedural', generator: 'gradient', params: { from, to, angleDeg: 180 } });
const stars = (d, params, extra = {}) => whole(d, { id: 'stars', kind: 'procedural', generator: 'starfield', params, ...extra });
/** The engine's layer: its id is the generator's, so a tool or a reader finds it by name. */
const engine = (d, generator, params = {}) => whole(d, { id: generator, kind: 'procedural', generator, params });
const sphere = (d, sceneId, from, to, starSeed) => ({
  layers: [sky(d, from, to), stars(d, { count: 400, seed: starSeed, twinkle: 0.4, drift: 0 }), engine(d, 'sphere', { ...FILM_SCENES[sceneId].params })],
  artifacts: artifactsOf('sphere'),
});

// What is laid over each scene's still, in scene order. `rows` are the scene's sentences (Masia's seat follows her words).
const DRESS = [
  // 1. A storybook on a nebula: stars over the still, and Masia, who introduces herself.
  (d, rows) => ({
    layers: [stars(d, { count: 90, seed: 12, twinkle: 0.2, drift: 0.02, color: '#cfe3ff' }, { blend: 'screen', opacity: 0.9 })],
    artifacts: [stillArtifact(1)],
    masia: { startMs: rows[1].startMs, endMs: rows.at(-1).endMs, seat: { x: 0.84, y: 0.72, scale: 0.3, tiltDeg: -6 } },
  }),
  // 2. The highway of ships: the film drew it with this painter.
  (d) => ({
    layers: [
      stars(d, { count: 120, seed: 21, twinkle: 0.3, drift: 0.01 }, { blend: 'screen', opacity: 0.8 }),
      whole(d, { id: 'traffic', kind: 'procedural', generator: 'traffic', params: { count: 70, lanes: 6, seed: 5, speed: 0.12, color: '#ffd27a', radius: 0.005, top: 0.4, bottom: 0.72 } }),
    ],
    artifacts: [stillArtifact(2)],
  }),
  // 3-6. The home sphere, its nest and the capsule: approach, the button, the fall, the snow.
  (d) => sphere(d, 's03', '#02030c', '#0b1030', 31),
  (d) => sphere(d, 's04', '#03050f', '#14305a', 41),
  (d) => sphere(d, 's05', '#050b1c', '#1d4f5a', 51),
  (d) => sphere(d, 's06', '#060a14', '#2a3550', 61),
  // 7. The island fly-over.
  (d) => ({ layers: [engine(d, 'island')], artifacts: artifactsOf('island') }),
  // 8-9. The pickup truck: page 8 drives, page 9 slides the strips in.
  (d) => ({ layers: [engine(d, 'pickup', { page: 8 })], artifacts: artifactsOf('pickup') }),
  (d) => ({ layers: [engine(d, 'pickup', { page: 9 })], artifacts: artifactsOf('pickup') }),
  // 10. The comic panes flip.
  (d) => ({ layers: [engine(d, 'comic-flip')], artifacts: artifactsOf('comic-flip') }),
  // 11. The papyrus and the stone letters.
  (d) => ({ layers: [engine(d, 'papyrus')], artifacts: artifactsOf('papyrus') }),
  // 12. The flight over the city: a hold on her home, short stops at the families and the clusters, the whole city at the end.
  (d) => ({ layers: [engine(d, 'city', { seed: 1, flightS: d / 1000, holdS: 3.5, gronoS: 1, nodeS: 1, finalS: 4 })], artifacts: artifactsOf('city') }),
];

/** The scene's published takes: their audio artifacts, and `voice` with one take a language, fresh against the scene's text. */
function narrator(scene, n) {
  const takes = LORE_VOICE.find((v) => v.scene === scene.id)?.langs ?? {};
  const artifacts = [];
  const voice = {};
  for (const lang of LANGUAGES) {
    const t = takes[lang];
    if (!t) continue;
    const artifact = `vo.${scene.id}.${lang}.w1`;
    artifacts.push({
      id: artifact,
      kind: 'audio',
      title: `The film's narrator, scene ${n}, ${LANGUAGE_NAMES[lang]}`,
      src: t.url,
      sha256: t.sha256,
      bytes: t.bytes,
      note: 'The published take, not stored in this repo (NOTICE).',
      peaks: `../../examples/lore-film/media/peaks/${lang}-${scene.id}.json`,
    });
    voice[lang] = {
      takes: [{
        id: 'w1',
        artifact,
        speechStartMs: t.speechStartMs,
        durMs: t.durMs,
        atMs: t.atMs,
        marks: t.marks,
        sha256: t.sha256,
        made: { adapter: 'published', voice: 'narrator', textHash: textHashOf(sceneText(scene, lang)), at: t.lastModified },
      }],
    };
  }
  return { artifacts, voice };
}

/** A sentence's text in every language its scene has a take in: English as published, the others as their take says it. */
function textOf(sceneId, i, en) {
  const takes = LORE_VOICE.find((v) => v.scene === sceneId)?.langs ?? {};
  const text = { en };
  for (const lang of LANGUAGES) if (lang !== 'en' && takes[lang]) text[lang] = takes[lang].marks[i].text;
  return text;
}

let repairs = 0;
const scenes = LORE_SCENES.map((data, k) => {
  const n = k + 1;
  const id = `s${pad(n)}`;
  const d = data.pageMs;
  const rows = repairCollapsed(data.sentences, d);
  repairs += rows.filter((r) => r.repaired).length;
  const last = k === LORE_SCENES.length - 1;
  const dress = DRESS[k](d, rows);
  const scene = {
    id,
    title: data.title,
    durMs: d,
    // The cut is 268484 ms; its twelve pages add up to 268480. The last 4 ms are a held frame.
    pauseMs: last ? PUBLISHED_TOTAL_MS - LORE_SCENES.reduce((sum, s) => sum + s.pageMs, 0) : 0,
    parked: false,
    sentences: rows.map((r, i) => ({ id: `${id}.${i + 1}`, text: textOf(id, i, r.text), startMs: r.startMs, endMs: r.endMs })),
    layers: [layer({ id: 'still', kind: 'image', src: `../../${stillOf(n)}`, startMs: 0, endMs: d, z: 0, fit: 'cover' }), ...dress.layers],
    ...(dress.masia ? { masia: dress.masia } : {}),
    camera: { keys: MOVES[k](d) },
    transitionIn: TRANSITIONS[k],
    shelf: [],
    artifacts: dress.artifacts,
  };
  const { artifacts, voice } = narrator(scene, n);
  return { ...scene, artifacts: [...scene.artifacts, ...artifacts], voice };
});

const spec = {
  version: 1,
  title: 'Lore film, English cut',
  fps: 30,
  size: { w: 1920, h: 1080 },
  languages: LANGUAGES,
  scenes,
  draft: { version: 0 },
};

const { warnings } = assertValid(spec);
const total = totalDurationMs(spec);
if (total !== PUBLISHED_TOTAL_MS) throw new Error(`total ${total} ms, expected ${PUBLISHED_TOTAL_MS}`);
// Keep the file pure ASCII: typographic quotes and the dash stay as \u escapes, which JSON.parse turns back into the characters.
const json = JSON.stringify(spec, null, 2).replace(/[^\x00-\x7F]/g, (c) => String.fromCharCode(92) + 'u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
writeFileSync(fileURLToPath(new URL('../examples/lore-12.json', import.meta.url)), `${json}\n`);
// The only warnings: the German text of the scenes the German files do not read.
const other = warnings.filter((w) => !(w.kind === 'language-missing' && w.path.endsWith('.text.de')));
if (other.length) throw new Error(`unexpected warnings:\n${other.map((w) => `  ${w.kind} ${w.path} - ${w.message}`).join('\n')}`);
console.log(`lore-12: ${scenes.length} scenes, ${(total / 1000).toFixed(3)} s, ${repairs} collapsed sentence(s) repaired, ${warnings.length} warnings (German text missing where no German take) -> examples/lore-12.json`);
