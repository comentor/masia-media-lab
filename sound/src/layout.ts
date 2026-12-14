/**
 * A picture of the film's sound: `audioTimeline` drawn as four lanes (voice, sfx, footage, bed) on one time axis, as SVG. The
 * clips are where the timeline says they are; the bed lane draws its gain envelope (fades and the duck under the voice) as a line,
 * with the duck windows shaded. Pure: the same timeline gives the same bytes.
 */
import { AUDIO_TRACKS, type AudioClip, type AudioTimeline } from '@masia-media-lab/spec';

export interface LayoutOptions {
  /** Width of the picture, px (default 960). */
  readonly width?: number;
  readonly title?: string;
}

const COLORS: Record<(typeof AUDIO_TRACKS)[number], string> = { voice: '#4f7cff', sfx: '#e8962e', footage: '#8a8f98', bed: '#2fa36b' };
const LANE = 46;
const GAP = 10;
const LEFT = 78;
const RIGHT = 16;
const TOP = 40;

const r1 = (v: number): string => (Math.round(v * 10) / 10).toString();
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function labelOf(c: AudioClip): string {
  if (c.track === 'voice') return `${c.sentenceId} ${c.takeId}${c.stale ? ' stale' : ''}`;
  if (c.track === 'sfx') return `${c.sfxId}${c.anchorMissed ? ' (anchor missed)' : ''}`;
  if (c.track === 'footage') return `${c.layerId}${c.muted ? ' muted' : ''}`;
  return c.src.split('/').pop() ?? 'bed';
}

export function layoutSvg(tl: AudioTimeline, opts: LayoutOptions = {}): string {
  const width = opts.width ?? 960;
  const span = Math.max(1, tl.durationMs);
  const plot = width - LEFT - RIGHT;
  const x = (ms: number): number => LEFT + (Math.max(0, Math.min(span, ms)) / span) * plot;
  const height = TOP + AUDIO_TRACKS.length * (LANE + GAP) + 24;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="11">`);
  out.push(`<rect width="${width}" height="${height}" fill="#14161a"/>`);
  out.push(`<text x="${LEFT}" y="22" fill="#e6e8eb" font-size="13">${esc(opts.title ?? `Sound of the film in ${tl.lang}`)}: ${r1(span / 1000)} s</text>`);

  const axisY = TOP + AUDIO_TRACKS.length * (LANE + GAP) + 4;
  const stepS = span > 60_000 ? 10 : span > 20_000 ? 5 : 1;
  for (let s = 0; s * 1000 <= span; s += stepS) {
    const px = x(s * 1000);
    out.push(`<line x1="${r1(px)}" y1="${TOP - 4}" x2="${r1(px)}" y2="${axisY}" stroke="#2b2f36" stroke-width="1"/>`);
    if ((s / stepS) % 2 === 0) out.push(`<text x="${r1(px)}" y="${axisY + 14}" fill="#8a8f98" text-anchor="middle">${s} s</text>`);
  }

  AUDIO_TRACKS.forEach((kind, lane) => {
    const y = TOP + lane * (LANE + GAP);
    const track = tl.tracks.find((t) => t.kind === kind);
    out.push(`<text x="10" y="${r1(y + LANE / 2 + 4)}" fill="#c9ccd1">${kind}</text>`);
    out.push(`<rect x="${LEFT}" y="${y}" width="${r1(plot)}" height="${LANE}" fill="#1d2026" opacity="0.8" rx="3"/>`);
    if (kind === 'bed') {
      for (const w of tl.duckWindows) out.push(`<rect x="${r1(x(w.startMs))}" y="${y}" width="${r1(Math.max(1, x(w.endMs) - x(w.startMs)))}" height="${LANE}" fill="#4f7cff" opacity="0.12"/>`);
    }
    for (const c of track?.clips ?? []) {
      const x0 = x(c.startMs);
      const w = Math.max(2, x(c.endMs) - x0);
      const stroke = c.stale || c.anchorMissed ? ' stroke="#ff5a5a" stroke-width="2"' : '';
      const fill = c.muted ? `fill="none" stroke="${COLORS[kind]}" stroke-dasharray="4 3"` : `fill="${COLORS[kind]}" opacity="${kind === 'bed' ? 0.35 : 0.85}"`;
      out.push(`<rect x="${r1(x0)}" y="${y + 6}" width="${r1(w)}" height="${LANE - 12}" rx="3" ${fill}${stroke}/>`);
      if (kind === 'bed' && c.envelope && c.envelope.length > 0) {
        const pts = c.envelope.map((p) => `${r1(x(p.tMs))},${r1(y + 6 + (1 - p.gain) * (LANE - 12))}`);
        out.push(`<polyline points="${r1(x(c.startMs))},${r1(y + 6 + (1 - c.envelope[0]!.gain) * (LANE - 12))} ${pts.join(' ')} ${r1(x(c.endMs))},${r1(y + 6 + (1 - c.envelope.at(-1)!.gain) * (LANE - 12))}" fill="none" stroke="#a8f0c8" stroke-width="1.5"/>`);
      }
      if (w > 28) out.push(`<text x="${r1(x0 + 4)}" y="${r1(y + LANE / 2 + 4)}" fill="#ffffff">${esc(labelOf(c))}</text>`);
    }
  });

  out.push('</svg>');
  return `${out.join('\n')}\n`;
}
