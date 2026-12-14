/**
 * Voice a film: say every sentence that has no usable take in one language with one adapter, write each as a WAV next to the film,
 * and add it to the spec as a take (through the spec's own `voiceTakeAdd`, so the record and the checks are the op's).
 *
 * Which sentences: by default those whose take is missing or stale (the text changed after it was read); `redo` says them all
 * again; `only` names some. Played scenes only. The file name carries the sentence, the language and a hash of everything that
 * shaped the sound (adapter, model, voice, settings, seed, text), so the same request finds its file again instead of a copy.
 *
 * `fit`: a take longer than its sentence window stretches the window's end, as far as the next sentence (and the scene) allow.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { sentenceSet, sentenceSounds, stableJson, unwrap, voiceTakeAdd, type FilmSpec } from '@masia-media-lab/spec';
import type { Voice } from './adapter.ts';
import { sha256Of } from './peaks.ts';
import { durationMs, encodeWav } from './wav.ts';

export interface TakesOptions {
  readonly lang: string;
  readonly voice: Voice;
  /** The film file's folder: `mediaDir` is under it. */
  readonly filmDir: string;
  /** Where the takes go, relative to the film file, with forward slashes (default `media/vo`). */
  readonly mediaDir?: string;
  readonly seed?: number;
  /** Only these sentence ids. */
  readonly only?: readonly string[];
  /** Say the sentences again even when their take is fine. */
  readonly redo?: boolean;
  /** Make the new take the one that plays (default true). */
  readonly pick?: boolean;
  readonly fit?: boolean;
  readonly progress?: (line: string) => void;
}

export interface MadeTake {
  sceneId: string;
  sentenceId: string;
  takeId: string;
  src: string;
  durMs: number;
  bytes: number;
  sha256: string;
  /** The sentence window grew to hold it (fit). */
  fittedEndMs?: number;
  /** It still outlasts its window (no fit, or no room). */
  overMs?: number;
}

export interface TakesResult {
  spec: FilmSpec;
  made: MadeTake[];
  skipped: Array<{ sentenceId: string; why: string }>;
}

export async function voiceFilm(spec: FilmSpec, opts: TakesOptions): Promise<TakesResult> {
  const { lang, voice } = opts;
  const mediaDir = (opts.mediaDir ?? 'media/vo').replace(/\\/g, '/').replace(/\/+$/, '');
  const seed = opts.seed ?? 1;
  const say = opts.progress ?? (() => undefined);
  let current = spec;
  const made: MadeTake[] = [];
  const skipped: TakesResult['skipped'] = [];

  for (const s of sentenceSounds(spec, lang)) {
    if (opts.only && !opts.only.includes(s.sentenceId)) continue;
    if (s.text.trim() === '') {
      skipped.push({ sentenceId: s.sentenceId, why: `no ${lang} text` });
      continue;
    }
    if (!opts.redo && (s.state === 'ok' || s.state === 'too-long')) {
      skipped.push({ sentenceId: s.sentenceId, why: `has take ${s.pick} (${s.state})` });
      continue;
    }
    const recipe = { adapter: voice.id, model: voice.info.model, voice: voice.info.voice, settings: voice.info.settings, seed, text: s.text };
    const key = createHash('sha256').update(stableJson(recipe)).digest('hex').slice(0, 10);
    const src = posix.join(mediaDir, `${s.sentenceId}.${lang}.${voice.id}-${key}.wav`);
    say(`${s.sentenceId}: "${s.text}"`);
    const pcm = await voice.say(s.text, lang, seed);
    const wav = encodeWav(pcm);
    const file = join(opts.filmDir, ...src.split('/'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, wav);
    const durMs = durationMs(pcm);
    const sha256 = sha256Of(wav);
    const scene = current.scenes.find((x) => x.id === s.sceneId)!;
    const sameFile = scene.sentences.find((x) => x.id === s.sentenceId)?.voice?.[lang]?.takes.find((t) => t.sha256 === sha256);
    if (sameFile && !opts.redo) {
      skipped.push({ sentenceId: s.sentenceId, why: `take ${sameFile.id} is this very file` });
      continue;
    }
    const added = unwrap(
      voiceTakeAdd(
        current,
        {
          sceneId: s.sceneId, sentenceId: s.sentenceId, lang,
          take: { src, durMs, sha256, bytes: wav.length, title: `Voice ${s.sentenceId} (${lang}), ${voice.id} ${voice.info.voice}`, made: { adapter: voice.id, model: voice.info.model, voice: voice.info.voice, seed, settings: { ...voice.info.settings } } },
          pick: opts.pick ?? true,
        },
        { expectedDraftVersion: current.draft.version },
      ),
    );
    current = added.spec;
    const take = added.changes.find((c) => c.kind === 'take.add')!;
    const entry: MadeTake = { sceneId: s.sceneId, sentenceId: s.sentenceId, takeId: take.field!.split('.').pop()!, src, durMs, bytes: wav.length, sha256 };
    const sc = current.scenes.find((x) => x.id === s.sceneId)!;
    const idx = sc.sentences.findIndex((x) => x.id === s.sentenceId);
    const sentence = sc.sentences[idx]!;
    const want = sentence.startMs + durMs;
    if (want > sentence.endMs && opts.fit) {
      const room = Math.min(sc.sentences[idx + 1]?.startMs ?? sc.durMs, sc.durMs);
      const endMs = Math.min(want, room);
      if (endMs > sentence.endMs) {
        current = unwrap(sentenceSet(current, { sceneId: s.sceneId, sentenceId: s.sentenceId, endMs }, { expectedDraftVersion: current.draft.version })).spec;
        entry.fittedEndMs = endMs;
      }
      if (want > endMs) entry.overMs = want - endMs;
    } else if (want > sentence.endMs) entry.overMs = want - sentence.endMs;
    made.push(entry);
  }
  return { spec: current, made, skipped };
}
