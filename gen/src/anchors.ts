import { downscale, toGray, verdictOf, type ShapeScore, type ShapeVerdict } from './shape.ts';
import type { Rgba } from './png.ts';

/**
 * Anchor frames.
 *
 * An anchor is a picture whose shapes the generated clip must keep: a render of the geography at a keyframe time, a still
 * from a plate, a frame an earlier take got right. The model sees the first and last anchors as its start and end images;
 * every anchor (middle ones too) is then a reference the generated clip is scored against at the same relative time.
 */

export type PickMode = 'even' | 'change';

/**
 * Choose `count` keyframe indices from a frame list. `even` spaces them in time. `change` starts from the first and last
 * frame and adds the frame that differs most from every frame already picked (farthest-point sampling on small gray
 * frames), which puts anchors where the picture actually changes instead of where the clock says.
 */
export function pickKeyframes(frames: Rgba[], count: number, mode: PickMode = 'even'): number[] {
  const n = frames.length;
  if (count < 1 || n === 0) return [];
  if (count >= n) return frames.map((_, i) => i);
  if (count === 1) return [0];
  if (mode === 'even') return [...new Set(Array.from({ length: count }, (_, i) => Math.round((i * (n - 1)) / (count - 1))))];
  const small = frames.map((f) => downscale(toGray(f), 48).data);
  const dist = (a: Float32Array, b: Float32Array) => {
    let s = 0;
    const m = Math.min(a.length, b.length);
    for (let i = 0; i < m; i++) s += Math.abs((a[i] as number) - (b[i] as number));
    return s / m;
  };
  const picked = [0, n - 1];
  while (picked.length < count) {
    let best = -1, bestD = -1;
    for (let i = 0; i < n; i++) {
      if (picked.includes(i)) continue;
      const d = Math.min(...picked.map((p) => dist(small[i] as Float32Array, small[p] as Float32Array)));
      if (d > bestD) { bestD = d; best = i; }
    }
    picked.push(best);
  }
  return picked.sort((a, b) => a - b);
}

/** The generated frame that sits at relative time `at` (0 = first, 1 = last). */
export function frameAt<T>(frames: T[], at: number): T {
  if (frames.length === 0) throw new Error('frameAt: no frames');
  return frames[Math.min(frames.length - 1, Math.max(0, Math.round(at * (frames.length - 1))))] as T;
}

export interface SheetCell {
  reference: Rgba;
  generated: Rgba;
  score: ShapeScore;
}

const BAR: Record<ShapeVerdict, [number, number, number]> = { aligned: [70, 170, 90], drifting: [225, 170, 50], moves: [200, 70, 60] };

/**
 * An evidence sheet as one PNG-ready image: a column per anchor, the reference on top, what the model made under it, and a
 * bar whose length is the score and whose colour is the verdict (green >= 70, amber 40-70, red below). No fonts: the
 * numbers live in the JSON report next to it, the sheet is for a quick look at WHERE the shapes moved.
 */
export function evidenceSheet(cells: SheetCell[], cellWidth = 240): Rgba {
  if (cells.length === 0) throw new Error('evidenceSheet: no cells');
  const gap = 6, barH = 10;
  const first = cells[0] as SheetCell;
  const cellH = Math.round((first.reference.height * cellWidth) / first.reference.width);
  const width = cells.length * cellWidth + (cells.length + 1) * gap;
  const height = 2 * cellH + barH + 4 * gap;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = data[i + 1] = data[i + 2] = 24; data[i + 3] = 255; }
  const put = (img: Rgba, ox: number, oy: number) => {
    for (let y = 0; y < cellH; y++) {
      for (let x = 0; x < cellWidth; x++) {
        const sx = Math.min(img.width - 1, Math.floor((x * img.width) / cellWidth)), sy = Math.min(img.height - 1, Math.floor((y * img.height) / cellH));
        const s = (sy * img.width + sx) * 4, d = ((oy + y) * width + ox + x) * 4;
        data[d] = img.data[s] as number; data[d + 1] = img.data[s + 1] as number; data[d + 2] = img.data[s + 2] as number; data[d + 3] = 255;
      }
    }
  };
  cells.forEach((c, i) => {
    const ox = gap + i * (cellWidth + gap);
    put(c.reference, ox, gap);
    put(c.generated, ox, 2 * gap + cellH);
    const [r, g, b] = BAR[verdictOf(c.score.score)];
    const len = Math.round((cellWidth * Math.max(0, Math.min(100, c.score.score))) / 100);
    for (let y = 0; y < barH; y++) for (let x = 0; x < len; x++) { const d = ((3 * gap + 2 * cellH + y) * width + ox + x) * 4; data[d] = r; data[d + 1] = g; data[d + 2] = b; }
  });
  return { width, height, data };
}
