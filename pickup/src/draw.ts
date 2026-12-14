/**
 * Draws a `PickupFrame` on a 2D canvas. The canvas may have any size: the design frame (1920 x 1080) is scaled to its
 * width. Images come from `assets` by artifact id; the wheel is drawn from `wheel.ts`. Offscreen canvases (window panes,
 * wheel layers, bubble cloud) are cached per assets object.
 */
import { DESIGN_H, DESIGN_W } from './params.ts';
import type { Frame, PickupData } from './data.ts';
import { DEG, hash2 as hash, type Mat } from './math.ts';
import type { BubbleState, Ellipse, PickupFrame, StripState } from './scene.ts';
import { wheelParts, type WheelLayer, type WheelOptions } from './wheel.ts';

export type ImageLike = CanvasImageSource & { width: number; height: number };
export type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

export interface PickupAssets {
  /** images by artifact id (street layers, car, interiors, masks, paper, packs, strips, masia panel) */
  images: Record<string, ImageLike | undefined>;
  /** frame table of the packs (data artifact `sprites`) */
  frames: Record<string, Frame>;
  /** makes an offscreen canvas; defaults to OffscreenCanvas or a DOM canvas */
  makeCanvas?: (w: number, h: number) => AnyCanvas;
}

export interface DrawOptions {
  /** device px per design px; default: canvas width / 1920 */
  scale?: number;
  /** wheel look (params wheelSpokes, wheelInkPx, wheelLightDeg) */
  wheel?: WheelOptions;
  /** draw the paper grain and vignette (default true) */
  paper?: boolean;
}

const rgba = (rgb: readonly number[], a = 1) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;

interface Cache {
  panes: Map<string, AnyCanvas>;
  wheels: Map<string, AnyCanvas>;
  cloud: Map<string, { wash: AnyCanvas; rim: AnyCanvas; size: [number, number] }>;
  pics: Map<string, AnyCanvas>;
}
const caches = new WeakMap<PickupAssets, Cache>();
function cacheOf(a: PickupAssets): Cache {
  let c = caches.get(a);
  if (!c) {
    c = { panes: new Map(), wheels: new Map(), cloud: new Map(), pics: new Map() };
    caches.set(a, c);
  }
  return c;
}

function makeCanvas(assets: PickupAssets, w: number, h: number): AnyCanvas {
  const W = Math.max(1, Math.ceil(w));
  const H = Math.max(1, Math.ceil(h));
  if (assets.makeCanvas) return assets.makeCanvas(W, H);
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(W, H);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return c;
}
const ctx2d = (c: AnyCanvas) => c.getContext('2d') as Canvas2D;

function setM(ctx: Canvas2D, K: number, m: Mat) {
  ctx.setTransform(K * m[0], K * m[1], K * m[2], K * m[3], K * m[4], K * m[5]);
}

function drawSprite(ctx: Canvas2D, assets: PickupAssets, K: number, d: { image: string; frame: string; m: Mat; x: number; y: number; w: number; h: number; alpha: number }, base: Mat = [1, 0, 0, 1, 0, 0]) {
  const img = assets.images[d.image];
  const f = assets.frames[d.frame];
  if (!img || !f || d.alpha <= 0) return;
  const m = d.m;
  const full: Mat = [
    base[0] * m[0] + base[2] * m[1],
    base[1] * m[0] + base[3] * m[1],
    base[0] * m[2] + base[2] * m[3],
    base[1] * m[2] + base[3] * m[3],
    base[0] * m[4] + base[2] * m[5] + base[4],
    base[1] * m[4] + base[3] * m[5] + base[5],
  ];
  setM(ctx, K, full);
  ctx.globalAlpha = d.alpha;
  const [rx, ry, rw, rh] = f.rect;
  ctx.drawImage(img, rx, ry, rw, rh, d.x, d.y, d.w, d.h);
  ctx.globalAlpha = 1;
}

/** a soft ellipse (radial gradient squashed into it): a blurred contact shadow without a blur filter */
function softEllipse(ctx: Canvas2D, K: number, e: Ellipse, rgb: readonly number[], hard = 0.55) {
  if (e.alpha <= 0 || e.rx <= 0 || e.ry <= 0) return;
  ctx.setTransform(K * e.rx, 0, 0, K * e.ry, K * e.cx, K * e.cy);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, rgba(rgb, e.alpha));
  g.addColorStop(hard, rgba(rgb, e.alpha * 0.8));
  g.addColorStop(1, rgba(rgb, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, 2 * Math.PI);
  ctx.fill();
}

function wheelCanvas(assets: PickupAssets, key: string, L: WheelLayer): AnyCanvas {
  const cache = cacheOf(assets).wheels;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = makeCanvas(assets, L.w, L.h);
  const x = ctx2d(c);
  const img = x.createImageData(L.w, L.h);
  img.data.set(L.data);
  x.putImageData(img, 0, 0);
  cache.set(key, c);
  return c;
}

function drawWheels(ctx: Canvas2D, assets: PickupAssets, K: number, f: PickupFrame, far: boolean, opts: WheelOptions) {
  const parts = wheelParts(opts);
  const okey = JSON.stringify(opts);
  const set = far ? parts.far : parts.near;
  const c0 = parts.meta.center + 0.5;
  for (const q of f.wheels) {
    if (q.far !== far) continue;
    const ss = q.drawR / parts.meta.rOut;
    for (const key of ['tire', 'disc', 'shade'] as const) {
      const L = (set as Record<string, WheelLayer | undefined>)[key];
      if (!L) continue;
      const cv = wheelCanvas(assets, `${okey}|${far}|${key}`, L);
      ctx.setTransform(K, 0, 0, K, 0, 0);
      ctx.translate(q.x, q.y);
      ctx.scale(q.sx, 1);
      if (key === 'disc') ctx.rotate(q.angle);
      ctx.drawImage(cv, -c0 * ss, -c0 * ss, L.w * ss, L.h * ss);
    }
  }
}

function cloudPath(ctx: Canvas2D, b: BubbleState, cx: number, cy: number, k: number) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, b.ea * k, b.eb * k, 0, 0, 2 * Math.PI);
  for (const l of b.lobes) {
    ctx.moveTo(cx + l.x * k + l.r * k, cy + l.y * k);
    ctx.arc(cx + l.x * k, cy + l.y * k, l.r * k, 0, 2 * Math.PI);
  }
}

const BUBBLE_LOOK = {
  pad: 48,
  blank: [255, 255, 255],
  wash: { rgb: [150, 178, 200], alpha: 0.06 },
  rim: { rgb: [46, 44, 54], alpha: 0.9, inset: 0.985 },
  insetFrac: 0.93,
  vignette: { from: 0.8, to: 1 },
  tail: { washAlpha: 0.12, rimAlpha: 0.9, rimWidthPx: 2.2 },
};

function cloudCanvases(assets: PickupAssets, b: BubbleState, K: number) {
  const key = `${b.w}|${b.h}|${b.ea}|${b.eb}|${b.lobes.length}|${b.lobes[0]?.r}|${K}`;
  const cache = cacheOf(assets).cloud;
  const hit = cache.get(key);
  if (hit) return hit;
  const P = BUBBLE_LOOK.pad;
  const CW = b.w + 2 * P;
  const CH = b.h + 2 * P;
  const wash = makeCanvas(assets, CW * K, CH * K);
  const wx = ctx2d(wash);
  wx.setTransform(K, 0, 0, K, 0, 0);
  wx.fillStyle = rgba(BUBBLE_LOOK.blank);
  cloudPath(wx, b, CW / 2, CH / 2, 1);
  wx.fill('nonzero');
  wx.fillStyle = rgba(BUBBLE_LOOK.wash.rgb, BUBBLE_LOOK.wash.alpha);
  cloudPath(wx, b, CW / 2, CH / 2, 1);
  wx.fill('nonzero');
  const rim = makeCanvas(assets, CW * K, CH * K);
  const rx = ctx2d(rim);
  rx.setTransform(K, 0, 0, K, 0, 0);
  rx.fillStyle = rgba(BUBBLE_LOOK.rim.rgb);
  cloudPath(rx, b, CW / 2, CH / 2, 1);
  rx.fill('nonzero');
  rx.globalCompositeOperation = 'destination-out';
  rx.fillStyle = '#000';
  cloudPath(rx, b, CW / 2, CH / 2, BUBBLE_LOOK.rim.inset);
  rx.fill('nonzero');
  const out = { wash, rim, size: [CW, CH] as [number, number] };
  cache.set(key, out);
  return out;
}

/** a bubble picture at size S, faded to a circle at its edge */
function picCanvas(assets: PickupAssets, b: BubbleState, name: string, K: number): AnyCanvas | null {
  const S = Math.round(b.picSize * K);
  const key = `${name}|${S}`;
  const cache = cacheOf(assets).pics;
  const hit = cache.get(key);
  if (hit) return hit;
  const img = assets.images[b.pack];
  const f = assets.frames[name];
  if (!img || !f) return null;
  const c = makeCanvas(assets, S, S);
  const x = ctx2d(c);
  x.drawImage(img, f.rect[0], f.rect[1], f.rect[2], f.rect[3], 0, 0, S, S);
  x.globalCompositeOperation = 'destination-in';
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(BUBBLE_LOOK.vignette.from, 'rgba(0,0,0,1)');
  g.addColorStop(BUBBLE_LOOK.vignette.to, 'rgba(0,0,0,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  cache.set(key, c);
  return c;
}

function drawBubble(ctx: Canvas2D, assets: PickupAssets, K: number, b: BubbleState) {
  const T = BUBBLE_LOOK.tail;
  for (const c of b.tail) {
    ctx.setTransform(K, 0, 0, K, 0, 0);
    ctx.globalAlpha = c.alpha;
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.r, 0, 2 * Math.PI);
    ctx.fillStyle = rgba(BUBBLE_LOOK.blank);
    ctx.fill();
    ctx.fillStyle = rgba(BUBBLE_LOOK.wash.rgb, T.washAlpha);
    ctx.fill();
    ctx.strokeStyle = rgba(BUBBLE_LOOK.rim.rgb, T.rimAlpha);
    ctx.lineWidth = T.rimWidthPx;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (!b.drawn) return;
  const cc = cloudCanvases(assets, b, K);
  const [CW, CH] = cc.size;
  ctx.save();
  ctx.setTransform(K, 0, 0, K, 0, 0);
  ctx.translate(b.cx, b.cy);
  ctx.rotate(b.rotDeg * DEG);
  ctx.scale(b.scale, b.scale);
  ctx.globalAlpha = b.vis;
  ctx.drawImage(cc.wash, -CW / 2, -CH / 2, CW, CH);
  ctx.save();
  cloudPath(ctx, b, 0, 0, BUBBLE_LOOK.insetFrac);
  ctx.clip('nonzero');
  const S = b.picSize;
  const A = b.from ? picCanvas(assets, b, b.from, K) : null;
  const B = b.to && b.to !== b.from ? picCanvas(assets, b, b.to, K) : null;
  if (A) ctx.drawImage(A, -S / 2, -S / 2, S, S);
  if (B && b.p > 0) {
    ctx.globalAlpha = b.vis * b.p;
    ctx.drawImage(B, -S / 2, -S / 2, S, S);
  }
  ctx.restore();
  ctx.globalAlpha = BUBBLE_LOOK.rim.alpha * b.vis;
  ctx.drawImage(cc.rim, -CW / 2, -CH / 2, CW, CH);
  ctx.restore();
  ctx.globalAlpha = 1;
}

/** the largest rect of `aspect` in an iw x ih picture, shrunk by `zoom`, centred on `focus` and kept inside */
export function coverCrop(iw: number, ih: number, aspect: number, focus: readonly [number, number] = [0.5, 0.5], zoom = 1) {
  const w = Math.min(iw, ih * aspect) / zoom;
  const h = w / aspect;
  const x = Math.min(iw - w, Math.max(0, focus[0] * iw - w / 2));
  const y = Math.min(ih - h, Math.max(0, focus[1] * ih - h / 2));
  return { x, y, w, h };
}

function panelFrame(ctx: Canvas2D, K: number, f: PickupFrame, x: number, y: number, w: number, h: number) {
  const L = f.stripLook;
  const SH = L.shadow;
  ctx.setTransform(K, 0, 0, K, 0, 0);
  ctx.save();
  ctx.shadowColor = rgba(SH.rgb, SH.alpha);
  ctx.shadowBlur = SH.blurPx * K;
  ctx.shadowOffsetX = SH.dxPx * K;
  ctx.shadowOffsetY = SH.dyPx * K;
  ctx.fillStyle = rgba(L.paperRgb);
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  ctx.fillStyle = rgba(L.inkRgb);
  ctx.fillRect(x + L.paperPx, y + L.paperPx, w - 2 * L.paperPx, h - 2 * L.paperPx);
}

function drawStrip(ctx: Canvas2D, assets: PickupAssets, K: number, f: PickupFrame, s: StripState) {
  const x0 = s.rect.x + s.dx;
  panelFrame(ctx, K, f, x0, s.rect.y, s.rect.w, s.rect.h);
  const img = assets.images[s.image];
  const ix = s.inner.x + s.dx;
  const iy = s.inner.y;
  if (!img) return;
  const crop = coverCrop(img.width, img.height, s.inner.w / s.inner.h, s.focus, s.cropZoom);
  const z = s.zoom;
  const sw = crop.w / z;
  const sh = crop.h / z;
  ctx.drawImage(img, crop.x + (crop.w - sw) * 0.5, crop.y + (crop.h - sh) * 0.5, sw, sh, ix, iy, s.inner.w, s.inner.h);
  if (!s.overlays.length) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(ix, iy, s.inner.w, s.inner.h);
  ctx.clip();
  for (const o of s.overlays) {
    if (o.kind === 'glow' && o.at) {
      const vx = ((o.at[0] * img.width - crop.x) / crop.w - 0.5 * (1 - 1 / z)) * z;
      const vy = ((o.at[1] * img.height - crop.y) / crop.h - 0.5 * (1 - 1 / z)) * z;
      const gx = ix + vx * s.inner.w;
      const gy = iy + vy * s.inner.h;
      const rr = (o.rFrac ?? 0.5) * s.inner.h;
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, rr);
      g.addColorStop(0, rgba(o.rgb, o.alpha));
      g.addColorStop(1, rgba(o.rgb, 0));
      ctx.globalCompositeOperation = (o.blend ?? 'screen') as GlobalCompositeOperation;
      ctx.fillStyle = g;
      ctx.fillRect(ix, iy, s.inner.w, s.inner.h);
      ctx.globalCompositeOperation = 'source-over';
    } else if (o.kind === 'rain') {
      const len = o.lenPx ?? 30;
      const sl = (o.slantDeg ?? 0) * DEG;
      const tan = Math.tan(sl);
      const dxL = len * Math.sin(sl);
      const dyL = len * Math.cos(sl);
      const period = s.inner.h + len;
      const span = tan * period;
      const seed = o.seed ?? 1;
      ctx.strokeStyle = rgba(o.rgb, o.alpha);
      ctx.lineWidth = o.widthPx ?? 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let j = 0; j < (o.count ?? 60); j += 1) {
        const v = (o.speedPxS ?? 800) * (1 + (o.speedJitter ?? 0) * (2 * hash(j, 2, seed) - 1));
        const y = ((hash(j, 1, seed) * period + (v * f.T) / 1000) % period) - len;
        const x = hash(j, 0, seed) * (s.inner.w + span) - span + tan * (y + len);
        ctx.moveTo(ix + x, iy + y);
        ctx.lineTo(ix + x + dxL, iy + y + dyL);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawMasiaPanel(ctx: Canvas2D, assets: PickupAssets, K: number, f: PickupFrame) {
  const M = f.masia;
  if (M.fill <= 0) return;
  ctx.globalAlpha = M.fill;
  panelFrame(ctx, K, f, M.rect.x, M.rect.y, M.rect.w, M.rect.h);
  const img = assets.images[M.image];
  if (img) {
    // the picture is cut to the hole already: drawn whole
    ctx.globalAlpha = M.fill;
    ctx.drawImage(img, M.inner.x, M.inner.y, M.inner.w, M.inner.h);
  }
  ctx.globalAlpha = 1;
}

/** Draw frame `f` on `ctx`. */
export function drawPickup(ctx: Canvas2D, f: PickupFrame, assets: PickupAssets, opts: DrawOptions = {}): void {
  const K = opts.scale ?? ctx.canvas.width / DESIGN_W;
  const img = (id: string) => assets.images[id];
  ctx.save();
  ctx.setTransform(K, 0, 0, K, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, DESIGN_W, DESIGN_H);

  // street layers (+ the warm far glow gag over the far one)
  for (const L of f.layers) {
    const im = img(L.image);
    if (!im) continue;
    ctx.setTransform(K, 0, 0, K, 0, 0);
    for (let r = 0; r < L.reps; r += 1) ctx.drawImage(im, L.x + r * L.period, L.y, L.w, L.h);
    if (L.id === 'far' && f.farGlow.k > 0) {
      const G = f.farGlow;
      const cy = G.y + G.h * 0.45;
      const g = ctx.createRadialGradient(DESIGN_W / 2, cy, 0, DESIGN_W / 2, cy, DESIGN_W * 0.7);
      g.addColorStop(0, rgba([255, 196, 120], Math.min(1, G.k * G.alpha * 2)));
      g.addColorStop(1, rgba([255, 196, 120], 0));
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = g;
      ctx.fillRect(0, G.y, DESIGN_W, G.h);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // street sprites behind the car, each with a contact shadow
  for (const s of f.street) {
    ctx.globalCompositeOperation = 'multiply';
    softEllipse(ctx, K, s.shadow, [40, 46, 58]);
    ctx.globalCompositeOperation = 'source-over';
    drawSprite(ctx, assets, K, s);
  }

  // far wheels and their shadows (under the body)
  ctx.globalCompositeOperation = 'multiply';
  for (const s of f.wheelShadows) if (s.far) {
    softEllipse(ctx, K, s, [40, 46, 58]);
    softEllipse(ctx, K, s.core, [40, 46, 58], 0.7);
  }
  ctx.globalCompositeOperation = 'source-over';
  drawWheels(ctx, assets, K, f, true, opts.wheel ?? {});

  // body shadow and near wheel shadows
  ctx.globalCompositeOperation = 'multiply';
  softEllipse(ctx, K, f.bodyShadow, [40, 46, 58], 0.6);
  for (const s of f.wheelShadows) if (!s.far) {
    softEllipse(ctx, K, s, [40, 46, 58]);
    softEllipse(ctx, K, s.core, [40, 46, 58], 0.7);
  }
  ctx.globalCompositeOperation = 'source-over';

  // windows: cabin, family and props, sill shade, cut by the pane mask
  const panes = cacheOf(assets).panes;
  for (const w of f.panes) {
    const PW = Math.ceil(w.w * K);
    const PH = Math.ceil(w.h * K);
    const key = `${w.slot}|${PW}|${PH}`;
    let pane = panes.get(key);
    if (!pane) {
      pane = makeCanvas(assets, PW, PH);
      panes.set(key, pane);
    }
    const pc = ctx2d(pane);
    pc.setTransform(1, 0, 0, 1, 0, 0);
    pc.globalCompositeOperation = 'source-over';
    pc.globalAlpha = 1;
    pc.clearRect(0, 0, PW, PH);
    pc.imageSmoothingEnabled = true;
    pc.imageSmoothingQuality = 'high';
    pc.setTransform(K, 0, 0, K, 0, 0);
    const inside = img(w.interior);
    if (inside) {
      const dw = w.w * w.kb;
      const dh = w.h * w.kb;
      pc.drawImage(inside, -(dw - w.w) / 2, -(dh - w.h) / 2, dw, dh);
    }
    for (const d of w.draws) drawSprite(pc, assets, K, d);
    pc.setTransform(K, 0, 0, K, 0, 0);
    const sy0 = w.h * (1 - 0.24);
    const sg = pc.createLinearGradient(0, sy0, 0, w.h);
    sg.addColorStop(0, rgba([70, 78, 92], 0));
    sg.addColorStop(1, rgba([70, 78, 92], w.sillAlpha));
    pc.globalCompositeOperation = 'multiply';
    pc.fillStyle = sg;
    pc.fillRect(0, sy0, w.w, w.h - sy0 + 1);
    const mask = img(w.maskImage);
    if (mask) {
      pc.globalCompositeOperation = 'destination-in';
      pc.drawImage(mask, w.mask[0], w.mask[1], w.mask[2], w.mask[3], 0, 0, w.w, w.h);
    }
    pc.globalCompositeOperation = 'source-over';
    ctx.setTransform(K, 0, 0, K, 0, 0);
    ctx.drawImage(pane, 0, 0, PW, PH, w.x, w.y, PW / K, PH / K);
  }

  // wheel wells (move with the body, only above the axle), then the near wheels on the road
  for (const q of f.wells) {
    ctx.save();
    ctx.setTransform(K, 0, 0, K, 0, 0);
    ctx.beginPath();
    ctx.rect(q.clip.x, q.clip.y, q.clip.w, q.clip.h);
    ctx.clip();
    ctx.fillStyle = q.rgb;
    ctx.beginPath();
    ctx.ellipse(q.x, q.y, q.rx, q.ry, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
  }
  drawWheels(ctx, assets, K, f, false, opts.wheel ?? {});

  // the body
  const car = img(f.car.image);
  ctx.setTransform(K, 0, 0, K, 0, 0);
  if (car) ctx.drawImage(car, f.car.x, f.car.y, f.car.w, f.car.h);

  // turn signal: a steady glow at both lamps
  if (f.turn.level > 0) {
    ctx.globalCompositeOperation = 'screen';
    for (const [x, y] of f.turn.pts) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, f.turn.glowPx);
      g.addColorStop(0, rgba([255, 206, 70], 0.9 * f.turn.level));
      g.addColorStop(0.25, rgba([255, 206, 70], 0.5 * f.turn.level));
      g.addColorStop(1, rgba([255, 206, 70], 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - f.turn.glowPx, y - f.turn.glowPx, 2 * f.turn.glowPx, 2 * f.turn.glowPx);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // wiper and tape
  if (f.wiper) {
    const W = f.wiper;
    const ca = Math.cos(W.deg * DEG);
    const sa = Math.sin(W.deg * DEG);
    ctx.strokeStyle = rgba([38, 36, 46], 0.9);
    ctx.lineCap = 'round';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(W.x, W.y);
    ctx.lineTo(W.x + ca * W.len, W.y + sa * W.len);
    ctx.stroke();
    const off = 2.7;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(W.x + ca * W.len * 0.3 + sa * off, W.y + sa * W.len * 0.3 - ca * off);
    ctx.lineTo(W.x + ca * W.len * 1.02 + sa * off, W.y + sa * W.len * 1.02 - ca * off);
    ctx.stroke();
    ctx.fillStyle = rgba([38, 36, 46], 0.9);
    ctx.beginPath();
    ctx.arc(W.x, W.y, 3.3, 0, 2 * Math.PI);
    ctx.fill();
  }
  for (const s of f.tape) {
    ctx.setTransform(K, 0, 0, K, 0, 0);
    ctx.translate(s.x, s.y);
    ctx.rotate(s.deg * DEG);
    ctx.scale(s.k, s.k);
    ctx.globalAlpha = 0.94 * s.alpha;
    ctx.fillStyle = rgba([224, 214, 184]);
    ctx.strokeStyle = rgba([128, 116, 92]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(-s.w / 2, -s.h / 2, s.w, s.h);
    ctx.fill();
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // the thought bubble
  if (f.bubble) drawBubble(ctx, assets, K, f.bubble);

  // comic strips of page 9, then the Masia panel in the hole
  for (const s of f.strips) if (s.on) drawStrip(ctx, assets, K, f, s);
  drawMasiaPanel(ctx, assets, K, f);

  // paper grain and a warm vignette, the same in every frame
  if (opts.paper !== false) {
    ctx.setTransform(K, 0, 0, K, 0, 0);
    ctx.globalCompositeOperation = 'multiply';
    const paper = img(f.paper.image);
    if (paper && f.paper.alpha > 0) {
      ctx.globalAlpha = f.paper.alpha;
      ctx.drawImage(paper, 0, 0, DESIGN_W, DESIGN_H);
      ctx.globalAlpha = 1;
    }
    if (f.paper.vignetteAlpha > 0) {
      const R = Math.hypot(DESIGN_W / 2, DESIGN_H / 2);
      const g = ctx.createRadialGradient(DESIGN_W / 2, DESIGN_H / 2, 0.6 * R, DESIGN_W / 2, DESIGN_H / 2, R);
      g.addColorStop(0, rgba([92, 80, 66], 0));
      g.addColorStop(1, rgba([92, 80, 66], f.paper.vignetteAlpha));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, DESIGN_W, DESIGN_H);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}

/** the frame table the drawer needs, from the data artifact */
export const framesOf = (data: PickupData): Record<string, Frame> => data.sprites.frames;
