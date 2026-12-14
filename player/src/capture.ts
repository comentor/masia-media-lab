import { totalReads } from './guard.ts';
import { loadCityWorld } from './city.ts';
import { ENGINE_LOADERS } from './engines.ts';
import { loadSpec } from './load.ts';
import { FilmPlayer } from './player.ts';
import { CITY_MISSING } from './render/assets.ts';

/**
 * The page API the export drives (`window.__MML__`). The export never touches the DOM: it asks for frame k's instant
 * and gets pixels back. Everything time-dependent is an argument, nothing is read from a clock.
 */
export interface CaptureApi {
  load(opts: { specUrl: string; scale?: number; lang?: string; captions?: 'off' | 'sentence' | 'karaoke'; masia?: boolean }): Promise<{
    totalMs: number;
    width: number;
    height: number;
    fps: number;
    missing: string[];
    /**
     * Why the 3D world of a `city` layer could not be made here (all of the reasons, one string), or null when it was made or the
     * film has no such layer. `missing` lists the same entries among the files that did not load; this one is kept apart because
     * a missing picture is drawn as a placeholder and the export goes on, and a missing world is not allowed to.
     */
    cityWorld: string | null;
    webCodecs: boolean;
  }>;
  /** Prepare + draw `tMs` and return its pixels: base64 raw RGBA (`raw`) or a PNG (`png`), plus the guard's verdict. */
  frame(tMs: number, format: 'raw' | 'png'): Promise<{ data: string; sceneId: string | null; wallReads: number }>;
  /** Prepare + draw `tMs` and return the SHA-256 of its pixels. */
  hash(tMs: number): Promise<{ hash: string; wallReads: number }>;
}

let player: FilmPlayer | null = null;

const toBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

const api: CaptureApi = {
  async load(opts) {
    const { spec } = await loadSpec(opts.specUrl);
    player?.dispose();
    player = await FilmPlayer.create({ spec, specUrl: new URL(opts.specUrl, location.href).href, scale: opts.scale, lang: opts.lang, captions: opts.captions ?? 'off', masia: opts.masia, city: loadCityWorld, engines: ENGINE_LOADERS });
    return {
      totalMs: player.totalMs,
      width: player.surface.width,
      height: player.surface.height,
      fps: spec.fps,
      missing: [...player.assets.missing],
      cityWorld: [...player.assets.missing].filter((m) => m.startsWith(CITY_MISSING)).join('; ') || null,
      webCodecs: typeof VideoDecoder !== 'undefined',
    };
  },
  async frame(tMs, format) {
    if (!player) throw new Error('load() first');
    await player.prepare(tMs);
    const { info, reads } = player.renderAtGuarded(tMs);
    let data: string;
    if (format === 'png') {
      const c = player.surface.canvas;
      const blob = c instanceof OffscreenCanvas ? await c.convertToBlob({ type: 'image/png' }) : await new Promise<Blob>((res) => (c as HTMLCanvasElement).toBlob((b) => res(b!), 'image/png'));
      data = await toBase64(blob);
    } else {
      data = await toBase64(new Blob([player.pixels()]));
    }
    return { data, sceneId: info.sceneId, wallReads: totalReads(reads) };
  },
  async hash(tMs) {
    if (!player) throw new Error('load() first');
    await player.prepare(tMs);
    const { reads } = player.renderAtGuarded(tMs);
    return { hash: await player.hash(), wallReads: totalReads(reads) };
  },
};

(window as unknown as { __MML__: CaptureApi }).__MML__ = api;
