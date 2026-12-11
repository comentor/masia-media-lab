import type { FilmSpec } from '@masia-media-lab/spec';
import type { Cue, CuePage } from '../src/footage';

// The film seeds and the bench (a film file in a temp folder plus a way to call tools on it) belong to the tool catalogue's tests.
export { TOTAL_MS, bench, film, sceneIds, seedScene, seedSpan, takes, type Bench } from '../../tools/test/helpers.ts';

/**
 * A sidecar shaped like the published one for the 12-scene film: pages as long as the scenes, and spoken words only while a
 * sentence is spoken. Each sentence's first word begins a little before the sentence does (the way a transcript's words
 * and a script's sentences disagree), so edges have to be moved onto word edges; scene s03's second sentence leads by 100 ms.
 */
export function syntheticCue(film: FilmSpec): Cue {
  let at = 1000; // the cut does not start at zero: the first page begins a little in
  const pages = film.scenes.map((scene, i) => {
    const words: CuePage['words'] = [];
    for (const [k, sentence] of scene.sentences.entries()) {
      const from = sentence.startMs - (scene.id === 's03' && k === 1 ? 100 : 20);
      const to = sentence.endMs - 20;
      for (let t = from, n = 0; t + 60 < to; t += 360, n++) words.push({ text: `w${n}`, startMs: t, endMs: Math.min(t + 300, to) });
    }
    const page: CuePage = { blockId: `b${i + 1}`, startMs: at, pageMs: scene.durMs, voiceMs: words.at(-1)?.endMs ?? 0, words };
    at += scene.durMs;
    return page;
  });
  return { schema: 1, lang: 'en', durationMs: at, pages };
}
