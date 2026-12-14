/**
 * Waveform peaks for the timeline's sound clips. A clip whose artifact names a peaks file (`mml-peaks/1`, made by the sound package)
 * reads that small JSON; a sound file without one is decoded once in the browser and measured the same way. A video's sound has
 * no waveform here. Each file is read once a page; a file that cannot be read draws as a plain bar.
 */
import { useEffect, useState } from 'react';
import type { AudioClip } from '@masia-media-lab/spec';
import { mediaUrl } from './model';
import type { PeaksLike } from './sound-lanes';

const PER_SECOND = 100;
const cache = new Map<string, Promise<PeaksLike | null>>();

function isPeaks(v: unknown): v is PeaksLike {
  const p = v as Partial<PeaksLike> & { format?: unknown };
  return !!p && p.format === 'mml-peaks/1' && typeof p.perSecond === 'number' && p.perSecond > 0 && Array.isArray(p.min) && Array.isArray(p.max);
}

async function fromFile(src: string): Promise<PeaksLike | null> {
  const Ctx = globalThis.OfflineAudioContext;
  if (!Ctx) return null;
  const res = await fetch(mediaUrl(src));
  if (!res.ok) return null;
  const audio = await new Ctx(1, 1, 44_100).decodeAudioData(await res.arrayBuffer());
  const rate = audio.sampleRate;
  const chans = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  const slices = Math.ceil((audio.length * PER_SECOND) / rate);
  const min: number[] = [];
  const max: number[] = [];
  for (let k = 0; k < slices; k += 1) {
    const from = Math.floor((k * rate) / PER_SECOND);
    const to = Math.min(audio.length, Math.floor(((k + 1) * rate) / PER_SECOND));
    let lo = 0;
    let hi = 0;
    for (const ch of chans) {
      for (let i = from; i < to; i += 1) {
        const s = ch[i]!;
        if (s < lo) lo = s;
        else if (s > hi) hi = s;
      }
    }
    min.push(Math.max(-127, Math.round(lo * 127)));
    max.push(Math.min(127, Math.round(hi * 127)));
  }
  return { perSecond: PER_SECOND, min, max };
}

function load(clip: AudioClip): Promise<PeaksLike | null> {
  const key = clip.peaks ?? clip.src;
  let got = cache.get(key);
  if (!got) {
    got = (async () => {
      try {
        if (clip.peaks) {
          const res = await fetch(mediaUrl(clip.peaks));
          const data: unknown = res.ok ? await res.json() : null;
          return isPeaks(data) ? data : null;
        }
        return await fromFile(clip.src);
      } catch {
        return null;
      }
    })();
    cache.set(key, got);
  }
  return got;
}

/** The peaks of a clip's file once they are read; null until then, and for a clip that has none (a video's sound). */
export function usePeaks(clip: AudioClip): PeaksLike | null {
  const wanted = clip.track !== 'footage';
  const [peaks, setPeaks] = useState<PeaksLike | null>(null);
  const key = wanted ? (clip.peaks ?? clip.src) : '';
  useEffect(() => {
    if (!key) return setPeaks(null);
    let live = true;
    void load(clip).then((p) => live && setPeaks(p));
    return () => {
      live = false;
    };
    // the clip object is new on every film change; its file is what matters
  }, [key]);
  return peaks;
}
