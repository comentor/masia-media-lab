/**
 * The page the flips happen on, as data (the `layout` artifact): the frame, the seven panel windows (the picture inside each
 * panel's paper and ink frame), Masia's panel in the middle row and her box. The numbers are the film's: they are where the
 * pictures are in the base image, so they are not knobs; a new page is a new base image with a new layout.
 */
import { z } from 'zod';
import { PANEL_IDS } from './params.ts';

const RectSchema = z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int().positive(), h: z.number().int().positive() });

export const LayoutSchema = z.object({
  frame: z.object({ w: z.number().int().positive(), h: z.number().int().positive() }),
  masia: z.object({ box: RectSchema, panel: RectSchema, window: RectSchema }),
  panels: z
    .array(z.object({ id: z.enum(PANEL_IDS), before: z.string(), after: z.string(), rect: RectSchema, window: RectSchema }))
    .length(PANEL_IDS.length),
});

export type Layout = z.infer<typeof LayoutSchema>;
export type LayoutRect = z.infer<typeof RectSchema>;

export function parseLayout(raw: unknown): Layout {
  const L = LayoutSchema.parse(raw);
  for (const [i, id] of PANEL_IDS.entries()) {
    if (L.panels[i]?.id !== id) throw new Error(`layout: panel ${i} is "${L.panels[i]?.id}", expected "${id}" (reading order)`);
    const w = L.panels[i].window;
    if (w.x < 0 || w.y < 0 || w.x + w.w > L.frame.w || w.y + w.h > L.frame.h) throw new Error(`layout: window of ${id} is outside the frame`);
  }
  return L;
}
