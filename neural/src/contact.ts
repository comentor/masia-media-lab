/**
 * The contact image of a run: one row per moment of the clip, three pictures a row, left to right: the pack's beauty frame (what the
 * city looks like), the depth control (what the model was given) and the model's output (what it made of it). No labels are drawn:
 * the order is the caption, in the README and in the report, and no font is needed.
 */
import { encodePng, type Rgba } from '@masia-media-lab/gen';

/** Box-filter (area average) resize: every output pixel is the mean of the source pixels it covers. */
export function resizeArea(src: Rgba, width: number, height: number): Rgba {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const y0 = (y * src.height) / height;
    const y1 = ((y + 1) * src.height) / height;
    for (let x = 0; x < width; x += 1) {
      const x0 = (x * src.width) / width;
      const x1 = ((x + 1) * src.width) / width;
      let r = 0;
      let g = 0;
      let b = 0;
      let weight = 0;
      for (let sy = Math.floor(y0); sy < Math.min(src.height, Math.ceil(y1)); sy += 1) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        for (let sx = Math.floor(x0); sx < Math.min(src.width, Math.ceil(x1)); sx += 1) {
          const w = wy * (Math.min(sx + 1, x1) - Math.max(sx, x0));
          const p = (sy * src.width + sx) * 4;
          r += src.data[p]! * w;
          g += src.data[p + 1]! * w;
          b += src.data[p + 2]! * w;
          weight += w;
        }
      }
      const o = (y * width + x) * 4;
      out[o] = Math.round(r / weight);
      out[o + 1] = Math.round(g / weight);
      out[o + 2] = Math.round(b / weight);
      out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
}

export function greyToRgba(grey: Uint8Array, width: number, height: number): Rgba {
  const data = new Uint8Array(width * height * 4);
  for (let p = 0; p < grey.length; p += 1) {
    data[p * 4] = grey[p]!;
    data[p * 4 + 1] = grey[p]!;
    data[p * 4 + 2] = grey[p]!;
    data[p * 4 + 3] = 255;
  }
  return { width, height, data };
}

/**
 * Which clip positions the contact image shows: the first frame, a third in, the last, and the worst frame when it is under its bar
 * (two thirds in otherwise), so a failing run shows where it failed. A failing run also shows the frame that passed nearest the middle
 * of the clip, to read the failing one against what the model made when it kept the shapes (none when no frame passed). Ascending,
 * without repeats. `bar` is one number for every frame, or one per frame (the gate's bar against the pack's own reading differs from
 * frame to frame): "worst" is then the frame furthest under its own bar.
 */
export function contactMoments(count: number, correlations: readonly number[], bar: number | readonly number[]): number[] {
  if (count < 1) return [];
  const last = count - 1;
  const barAt = (k: number): number => (typeof bar === 'number' ? bar : (bar[k] ?? Number.NaN));
  const key = (k: number): number => (Number.isNaN(correlations[k]!) ? Number.NEGATIVE_INFINITY : correlations[k]! - barAt(k));
  let worst = -1;
  for (let k = 0; k < Math.min(count, correlations.length); k += 1) if (worst < 0 || key(k) < key(worst)) worst = k;
  const failing = worst >= 0 && !(correlations[worst]! >= barAt(worst));
  const moments = new Set([0, Math.round(last / 3), failing ? worst : Math.round((2 * last) / 3), last]);
  if (failing) {
    let passing = -1;
    for (let k = 0; k < Math.min(count, correlations.length); k += 1) {
      if (!(correlations[k]! >= barAt(k)) || moments.has(k)) continue;
      if (passing < 0 || Math.abs(k - last / 2) < Math.abs(passing - last / 2)) passing = k;
    }
    if (passing >= 0) moments.add(passing);
  }
  return [...moments].sort((a, b) => a - b);
}

/** Lays `rows` of pictures on a dark ground, every picture resized to `cellWidth` wide (the first picture's aspect), `gap` pixels apart. */
export function contactSheet(rows: readonly (readonly Rgba[])[], cellWidth: number, gap = 4): Rgba {
  const first = rows[0]?.[0];
  if (!first) throw new Error('a contact sheet needs at least one picture');
  const cellHeight = Math.round((cellWidth * first.height) / first.width);
  const columns = Math.max(...rows.map((r) => r.length));
  const width = columns * cellWidth + (columns + 1) * gap;
  const height = rows.length * cellHeight + (rows.length + 1) * gap;
  const data = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p += 1) {
    data[p * 4] = 16;
    data[p * 4 + 1] = 16;
    data[p * 4 + 2] = 20;
    data[p * 4 + 3] = 255;
  }
  rows.forEach((row, r) => {
    row.forEach((picture, c) => {
      const cell = resizeArea(picture, cellWidth, cellHeight);
      const left = gap + c * (cellWidth + gap);
      const top = gap + r * (cellHeight + gap);
      for (let y = 0; y < cellHeight; y += 1) data.set(cell.data.subarray(y * cellWidth * 4, (y + 1) * cellWidth * 4), ((top + y) * width + left) * 4);
    });
  });
  return { width, height, data };
}

export const sheetPng = (sheet: Rgba): Uint8Array => encodePng(sheet);
