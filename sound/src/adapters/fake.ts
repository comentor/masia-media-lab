/**
 * No model: a voice-shaped tone pattern, one hum per word, as long as the text would take to say (`msPerChar`, default 62 ms a
 * character, at least `minMs`). The text and the seed pick the pitches, so the same sentence gives the same samples every time
 * and a changed sentence gives other ones. For tests, CI and laying out a film before anybody voices it.
 */
import type { VoiceAdapter } from '../adapter.ts';
import { seededRandom } from '../random.ts';

const RATE = 24_000;

const num = (v: unknown, name: string, fallback: number): number => {
  const n = v === undefined ? fallback : Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`fake: ${name} is a number over 0, got ${String(v)}`);
  return n;
};

const fake: VoiceAdapter = {
  id: 'fake',
  needsEnv: [],
  describe(config) {
    const msPerChar = num(config['msPerChar'], 'msPerChar', 62);
    const minMs = num(config['minMs'], 'minMs', 400);
    return {
      model: 'tone-pattern',
      voice: 'tone',
      langs: typeof config['langs'] === 'string' ? config['langs'].split(',') : ['en', 'uk', 'de', 'fr', 'es'],
      settings: { msPerChar, minMs },
      deterministic: true,
      needs: 'nothing',
      what: 'a hum per word as long as the sentence would take to say, from the text and the seed',
    };
  },
  async say({ text, seed, config }) {
    const { settings } = fake.describe(config);
    const words = text.trim().split(/\s+/).filter(Boolean);
    const totalMs = Math.max(settings['minMs'] as number, Math.round(text.trim().length * (settings['msPerChar'] as number)));
    const samples = new Float32Array(Math.round((totalMs * RATE) / 1000));
    const chars = Math.max(1, words.reduce((n, w) => n + w.length + 1, 0));
    const rand = seededRandom(`${seed}:${text}`);
    let at = 0;
    for (const w of words) {
      const len = Math.floor((samples.length * (w.length + 1)) / chars);
      const voiced = Math.floor(len * 0.8);
      const f0 = 110 + rand() * 90;
      for (let i = 0; i < voiced; i += 1) {
        const t = i / RATE;
        const env = Math.sin((Math.PI * i) / voiced) ** 2;
        const s = Math.sin(2 * Math.PI * f0 * t) + 0.5 * Math.sin(4 * Math.PI * f0 * t) + 0.25 * Math.sin(6 * Math.PI * f0 * t);
        samples[at + i] = 0.3 * env * s;
      }
      at += len;
    }
    return { rate: RATE, samples };
  },
};

export default fake;
