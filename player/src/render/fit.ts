export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Place a `sw` x `sh` picture in a `w` x `h` frame: `cover` fills the frame and crops, `contain` fits inside. Centered. */
export function fitRect(sw: number, sh: number, w: number, h: number, mode: 'cover' | 'contain' = 'cover'): Rect {
  if (!(sw > 0 && sh > 0)) return { x: 0, y: 0, w, h };
  const k = mode === 'cover' ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh);
  const dw = sw * k;
  const dh = sh * k;
  return { x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh };
}
