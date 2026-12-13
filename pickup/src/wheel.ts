/**
 * The wheel, drawn by code as three RGBA layers of one square sprite: `tire` (still body of the tyre with the tread band
 * seen in 3/4), `disc` (turns: lip, spokes, hub, cap) and `shade` (still light and shadow over the disc). Far wheels are the
 * same tyre and disc in the shade under the body, without ink and with a soft edge. Edges are anti-aliased from a signed
 * distance (±0.5 px). The sprite centre is the centre of pixel (`center`, `center`): the disc turns and the 3/4 squash
 * happens around it. `rOut` is the outer edge of the tyre face; the drawer scales it to the wheel radius in the frame.
 *
 * Pure: the same options give the same bytes.
 */
import { smoothstep } from './math.ts';

export interface WheelOptions {
  /** radius of the tyre face in sprite px */
  rPx?: number;
  spokes?: number;
  /** ink line width, sprite px */
  inkPx?: number;
  /** light direction, degrees (0 right, -90 up) */
  lightDeg?: number;
}

export interface WheelLayer {
  w: number;
  h: number;
  /** RGBA, straight alpha */
  data: Uint8ClampedArray;
}
export interface WheelParts {
  near: { tire: WheelLayer; disc: WheelLayer; shade: WheelLayer };
  far: { tire: WheelLayer; disc: WheelLayer };
  meta: { size: number; center: number; rOut: number; rDisc: number; treadPx: number };
}

type RGB = [number, number, number];

/** the look of the comic wheel (colours and proportions of the radius) */
export const WHEEL_LOOK = {
  tire: [82, 78, 74] as RGB,
  sidewall: { from: 0.62, to: 0.76, rgb: [118, 113, 106] as RGB },
  tread: { from: 0.93, rgb: [60, 58, 56] as RGB },
  rib: { r: 0.82, widthFracR: 0.012, k: 0.5, rgb: [46, 44, 42] as RGB },
  tireShade: { fromV: -0.85, toV: 0.9, top: [112, 107, 101] as RGB, topK: 0.45, bottom: [34, 34, 36] as RGB, bottomK: 0.55 },
  sideGlint: { from: 0.68, to: 0.92, pow: 6, k: 0.4, rgb: [160, 155, 147] as RGB },
  tread3d: {
    depthFracR: 0.28,
    top: [112, 107, 100] as RGB,
    bottom: [38, 38, 40] as RGB,
    edgeInk: 0.55,
    grooves: { at: [0.36, 0.68], widthPx: 5, k: 0.55, rgb: [22, 22, 24] as RGB },
    sheen: { k: 0.42, rgb: [168, 162, 152] as RGB },
  },
  under: [38, 37, 36] as RGB,
  lip: { from: 0.565, to: 0.62, rgb: [204, 199, 188] as RGB },
  lipShade: { from: 0.535, to: 0.565, rgb: [132, 128, 120] as RGB },
  barrel: { from: 0.485, rgb: [104, 100, 94] as RGB },
  face: [174, 169, 159] as RGB,
  spokeHalfWFracR: 0.072,
  outerK: 1.35,
  hole: { r0: 0.228, r1: 0.485, rgb: [46, 45, 42] as RGB, rgbIn: [72, 70, 66] as RGB, roundFracR: 0.035 },
  hub: { r: 0.194, rgb: [188, 183, 173] as RGB },
  cap: { r: 0.111, rgb: [160, 155, 146] as RGB },
  recess: { r: 0.064, rgb: [92, 89, 85] as RGB },
  discShade: { dark: { rgb: [18, 20, 26] as RGB, k: 0.38, from: 0.15 }, light: { rgb: [255, 249, 232] as RGB, k: 0.16, from: 0.35 } },
  lipGlint: { pow: 10, k: 0.55, rgb: [255, 252, 240] as RGB },
  far: { shade: { rgb: [28, 30, 36] as RGB, mix: 0.72 }, discFlat: 0.7, featherPx: 4 },
  outline: { rgb: [38, 36, 46] as RGB, alpha: 0.85 },
};

const cache = new Map<string, WheelParts>();

/** The three layers of the wheel (near set) and two of the far set; cached per options. */
export function wheelParts(opts: WheelOptions = {}): WheelParts {
  const R0 = opts.rPx ?? 300;
  const spokes = opts.spokes ?? 5;
  const inkPx = opts.inkPx ?? 4;
  const lightDeg = opts.lightDeg ?? -125;
  const key = [R0, spokes, inkPx, lightDeg].join('|');
  const hit = cache.get(key);
  if (hit) return hit;
  const Q = WHEEL_LOOK;
  const F = Q.far;
  const D = Q.tread3d.depthFracR * R0;
  const half = Math.ceil(R0 + D + inkPx + 3);
  const size = 2 * half + 1;
  const rDisc = Q.lip.to * R0;
  const cov = (sd: number) => Math.min(1, Math.max(0, sd + 0.5));
  const soft = (sd: number) => smoothstep(-F.featherPx / 2, F.featherPx / 2, sd);
  const line = (sd: number) => cov(inkPx / 2 - Math.abs(sd));
  const line2 = (sd: number, w: number) => cov(w / 2 - Math.abs(sd));
  const mix = (c: number[], rgb: RGB, t: number) => {
    if (t > 0) for (let k = 0; k < 3; k += 1) c[k]! += (rgb[k]! - c[k]!) * Math.min(1, t);
  };
  const smin = (p: number, q: number, k: number) => {
    const hh = Math.max(k - Math.abs(p - q), 0) / k;
    return Math.min(p, q) - (hh * hh * k) / 4;
  };
  const lit = (lightDeg * Math.PI) / 180;
  const Lx = Math.cos(lit);
  const Ly = Math.sin(lit);
  const step = spokes > 0 ? (2 * Math.PI) / spokes : 0;
  const H = Q.hole;
  const ink = Q.outline.alpha;
  const SH = F.shade;
  const layer = (paint: (dx: number, dy: number) => number[] | null): WheelLayer => {
    const out = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const px = paint(x - half, y - half);
        if (!px || px[3]! <= 0) continue;
        const o = (y * size + x) * 4;
        for (let k = 0; k < 3; k += 1) out[o + k] = Math.round(px[k]!);
        out[o + 3] = Math.round(Math.min(1, px[3]!) * 255);
      }
    }
    return { w: size, h: size, data: out };
  };
  // tyre body: the face (circle R0) united with the tread band (circle R0 shifted right by D)
  const tire = (far: boolean) => (dx: number, dy: number) => {
    const rho0 = Math.hypot(dx, dy);
    const rho1 = Math.hypot(dx - D, dy);
    const sdOut = Math.max(R0 - rho0, R0 - rho1);
    const a = far ? soft(sdOut) : cov(sdOut);
    if (a <= 0) return null;
    const v = dy / R0;
    let c: number[];
    if (rho0 <= R0) {
      const rr = rho0 / R0;
      c = [...Q.tire];
      mix(c, Q.sidewall.rgb, smoothstep(Q.sidewall.to, Q.sidewall.from, rr));
      mix(c, Q.tread.rgb, smoothstep(Q.tread.from, Q.tread.from + 0.04, rr));
      mix(c, Q.rib.rgb, Q.rib.k * line2(rho0 - Q.rib.r * R0, Q.rib.widthFracR * R0));
      const T = Q.tireShade;
      const g = smoothstep(T.fromV, T.toV, v);
      mix(c, T.top, (1 - g) * T.topK);
      mix(c, T.bottom, g * T.bottomK);
      const G = Q.sideGlint;
      const cosA = rho0 > 0 ? (dx * Lx + dy * Ly) / rho0 : 0;
      mix(c, G.rgb, G.k * Math.max(0, cosA) ** G.pow * smoothstep(G.from, G.from + 0.06, rr) * (1 - smoothstep(G.to - 0.06, G.to, rr)));
      mix(c, Q.under, cov(rDisc - rho0));
    } else {
      const T3 = Q.tread3d;
      c = [...T3.top];
      mix(c, T3.bottom, smoothstep(-0.9, 0.9, v));
      // s: where the point lies across the band (0 at the face edge, 1 at the outer edge)
      const s = Math.min(1, Math.max(0, (dx - Math.sqrt(Math.max(0, R0 * R0 - dy * dy))) / D));
      const GV = T3.grooves;
      for (const at of GV.at) mix(c, GV.rgb, GV.k * line2((s - at) * D, GV.widthPx));
      mix(c, T3.sheen.rgb, T3.sheen.k * Math.sin(Math.PI * s) ** 2 * (1 - smoothstep(-0.9, 0.5, v)));
    }
    if (far) mix(c, SH.rgb, SH.mix);
    else {
      const edge = line(sdOut - inkPx / 2);
      const seam = line(rho0 - R0) * cov(R0 - rho1 - inkPx) * Q.tread3d.edgeInk;
      mix(c, Q.outline.rgb, Math.max(edge, seam) * ink);
    }
    return [...c, a];
  };
  // disc (turns): lip, lip shade, dark barrel, spokes and holes, hub, cap with its recess
  const disc = (far: boolean) => (dx: number, dy: number) => {
    const rho = Math.hypot(dx, dy);
    const a = far ? soft(rDisc - rho) : cov(rDisc + inkPx / 2 - rho);
    if (a <= 0) return null;
    const rr = rho / R0;
    const c: number[] = [...Q.lip.rgb];
    mix(c, Q.lipShade.rgb, cov(Q.lipShade.to * R0 - rho));
    mix(c, Q.barrel.rgb, cov(Q.lipShade.from * R0 - rho));
    mix(c, Q.face, cov(Q.barrel.from * R0 - rho));
    let sdHole = -Infinity;
    if (step > 0) {
      const th = Math.atan2(dy, dx) + Math.PI / 2;
      const dd = ((th % step) + step) % step;
      const delta = Math.min(dd, step - dd);
      const along = Math.min(1, Math.max(0, (rr - H.r0) / (H.r1 - H.r0)));
      const hw = Q.spokeHalfWFracR * R0 * (1 + (Q.outerK - 1) * along);
      sdHole = smin(smin(rho * Math.sin(delta) - hw, rho - H.r0 * R0, H.roundFracR * R0), H.r1 * R0 - rho, H.roundFracR * R0);
      const holeC: number[] = [...H.rgbIn];
      mix(holeC, H.rgb, along);
      mix(c, holeC as RGB, cov(sdHole));
    }
    mix(c, Q.hub.rgb, cov(Q.hub.r * R0 - rho));
    mix(c, Q.cap.rgb, cov(Q.cap.r * R0 - rho));
    mix(c, Q.recess.rgb, cov(Q.recess.r * R0 - rho));
    if (far) {
      mix(c, Q.face, F.discFlat);
      mix(c, SH.rgb, SH.mix);
    } else {
      const inkK = Math.max(
        line(rho - rDisc),
        Number.isFinite(sdHole) ? line(sdHole) : 0,
        line(rho - Q.hub.r * R0),
        line(rho - Q.cap.r * R0),
        line(rho - Q.recess.r * R0) * 0.7,
      );
      mix(c, Q.outline.rgb, inkK * ink);
    }
    return [...c, a];
  };
  // light and shadow over the disc (still): shadow away from the light, light towards it, a glint on the lip
  const shade = (dx: number, dy: number) => {
    const rho = Math.hypot(dx, dy);
    const a0 = cov(rDisc - rho);
    if (a0 <= 0) return null;
    const S = Q.discShade;
    const v = (dx * Lx + dy * Ly) / rDisc;
    const ad = a0 * S.dark.k * smoothstep(S.dark.from, -1, v);
    const cosA = rho > 0 ? (dx * Lx + dy * Ly) / rho : 0;
    const lipBand = cov(rho - Q.lip.from * R0) * cov(rDisc - rho);
    const G = Q.lipGlint;
    const al = Math.min(1, a0 * (S.light.k * smoothstep(S.light.from, 1, v) + G.k * lipBand * Math.max(0, cosA) ** G.pow));
    const a = 1 - (1 - ad) * (1 - al);
    if (a <= 0) return null;
    const lc = lipBand > 0 ? G.rgb : S.light.rgb;
    const c = [0, 1, 2].map((k) => (S.dark.rgb[k]! * ad * (1 - al) + lc[k]! * al) / a);
    return [...c, a];
  };
  const parts: WheelParts = {
    near: { tire: layer(tire(false)), disc: layer(disc(false)), shade: layer(shade) },
    far: { tire: layer(tire(true)), disc: layer(disc(true)) },
    meta: { size, center: half, rOut: R0, rDisc, treadPx: D },
  };
  cache.set(key, parts);
  return parts;
}
