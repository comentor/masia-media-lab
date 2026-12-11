import type { Lang, Layer, Params } from '../types.ts';
import { num, rgba, str } from '../gen/params.ts';
import { litWord, type TimedWord } from './captions.ts';

type Measure = (text: string) => number;

/** Greedy word wrap to `maxWidth`. A single word wider than the line gets a line of its own. */
export function wrapLines(text: string, maxWidth: number, measure: Measure): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const trial = line ? `${line} ${word}` : word;
    if (line && measure(trial) > maxWidth) {
      lines.push(line);
      line = word;
    } else line = trial;
  }
  if (line) lines.push(line);
  return lines;
}

const FONT_STACK = '"Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif';

export interface TextStyle {
  sizePx: number;
  weight: number;
  y: number;
  box: boolean;
}

export const STYLES: Record<'title' | 'caption', (h: number) => TextStyle> = {
  title: (h) => ({ sizePx: h * 0.075, weight: 700, y: 0.5, box: false }),
  caption: (h) => ({ sizePx: h * 0.04, weight: 500, y: 0.88, box: true }),
};

/** A text layer: `layer.text.value[lang]` in the layer's style; `params` x, y, size, color, maxWidth override. */
export function drawTextLayer(ctx: CanvasRenderingContext2D, layer: Layer, lang: Lang, frame: { w: number; h: number }): void {
  if (!layer.text) return;
  const value = layer.text.value[lang] ?? Object.values(layer.text.value)[0] ?? '';
  const base = STYLES[layer.text.style](frame.h);
  const p: Params | undefined = layer.params;
  drawBlock(ctx, value, frame, {
    sizePx: num(p, 'size', base.sizePx / frame.h) * frame.h,
    weight: base.weight,
    cy: num(p, 'y', base.y) * frame.h,
    cx: num(p, 'x', 0.5) * frame.w,
    maxWidth: num(p, 'maxWidth', 0.8) * frame.w,
    color: str(p, 'color', '#ffffff'),
    box: base.box,
  });
}

interface BlockStyle {
  sizePx: number;
  weight: number;
  cx: number;
  cy: number;
  maxWidth: number;
  color: string;
  box: boolean;
}

function drawBlock(ctx: CanvasRenderingContext2D, text: string, _frame: { w: number; h: number }, s: BlockStyle): void {
  ctx.font = `${s.weight} ${Math.round(s.sizePx)}px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = wrapLines(text, s.maxWidth, (t) => ctx.measureText(t).width);
  const lineH = s.sizePx * 1.28;
  const top = s.cy - ((lines.length - 1) * lineH) / 2;
  if (s.box && lines.length) {
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + s.sizePx * 1.2;
    const h = lines.length * lineH + s.sizePx * 0.5;
    ctx.fillStyle = 'rgba(8,10,20,0.55)';
    ctx.fillRect(s.cx - w / 2, s.cy - h / 2, w, h);
  }
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = s.sizePx * 0.18;
  ctx.fillStyle = s.color;
  lines.forEach((l, i) => ctx.fillText(l, s.cx, top + i * lineH));
  ctx.shadowBlur = 0;
}

/**
 * Narration captions drawn by the player from the scene's sentences, never burned into the master: whole-sentence
 * (`karaoke` false) or word by word with the spoken words lit (`karaoke` true, from `words`).
 */
export function drawCaption(
  ctx: CanvasRenderingContext2D,
  text: string,
  frame: { w: number; h: number },
  opts: { karaoke?: { words: readonly TimedWord[]; localMs: number } },
): void {
  const sizePx = frame.h * 0.042;
  ctx.save();
  ctx.font = `600 ${Math.round(sizePx)}px ${FONT_STACK}`;
  ctx.textBaseline = 'middle';
  const maxWidth = frame.w * 0.78;
  const lines = wrapLines(text, maxWidth, (t) => ctx.measureText(t).width);
  const lineH = sizePx * 1.3;
  const cy = frame.h * 0.89 - ((lines.length - 1) * lineH) / 2;
  const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + sizePx * 1.4;
  const boxH = lines.length * lineH + sizePx * 0.6;
  ctx.fillStyle = 'rgba(6,8,18,0.62)';
  ctx.fillRect(frame.w / 2 - boxW / 2, cy - lineH / 2 - sizePx * 0.3, boxW, boxH);
  const k = opts.karaoke;
  const lit = k ? litWord(k.words, k.localMs) : -1;
  let wordIdx = 0;
  ctx.textAlign = 'left';
  const space = ctx.measureText(' ').width;
  lines.forEach((line, li) => {
    const words = line.split(' ');
    const widths = words.map((w) => ctx.measureText(w).width);
    let x = frame.w / 2 - (widths.reduce((a, b) => a + b, 0) + space * (words.length - 1)) / 2;
    words.forEach((w, wi) => {
      const spoken = !k || wordIdx < lit;
      const current = !!k && wordIdx === lit;
      ctx.fillStyle = spoken ? '#ffffff' : current ? '#ffe9a8' : rgba('#ffffff', 0.5);
      ctx.fillText(w, x, cy + li * lineH);
      x += widths[wi]! + space;
      wordIdx += 1;
    });
  });
  ctx.restore();
}
