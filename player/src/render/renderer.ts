import { GENERATORS, areaOf } from '../gen/index.ts';
import { num } from '../gen/params.ts';
import { applyLayerView, layerView, sampleCamera, type CameraState } from '../time/camera.ts';
import { clamp01 } from '../time/easing.ts';
import { clipTimeMs } from '../time/retime.ts';
import { buildTimeline, layerVisible, locate, type TimedScene, type Timeline } from '../time/timeline.ts';
import { openingFrame, transitionFrame } from '../time/transitions.ts';
import type { FilmSpec, Lang, Layer, Scene } from '../types.ts';
import type { AssetView } from './assets.ts';
import { activeSentence, sentenceText, wordTimings } from './captions.ts';
import { fitRect } from './fit.ts';
import { drawMasia } from './masia.ts';
import type { Surface, SurfaceFactory } from './surface.ts';
import { drawCaption, drawTextLayer } from './text.ts';

export interface RendererOptions {
  /** Where frames are drawn. Its pixel size sets the scale: pixels / spec.size. */
  surface: Surface;
  /** Makes off-screen buffers the size of `surface` (a scene is rendered into one during a transition). */
  makeSurface: SurfaceFactory;
  assets: AssetView;
  /** The language of text layers and captions; default the spec's first. */
  lang?: Lang;
  /** Draw narration captions from the scene's sentences: off (default; the picture stays clean), sentence, karaoke. */
  captions?: 'off' | 'sentence' | 'karaoke';
  /** Draw the Masia overlay (default true). */
  masia?: boolean;
}

/** What one `renderAt` call drew. Cheap to build; the dev HUD and the tests read it. */
export interface FrameInfo {
  tMs: number;
  sceneId: string | null;
  sceneIndex: number;
  localMs: number;
  camera: CameraState;
  transition: { kind: string; progress: number } | null;
  layers: string[];
  /** Layers that wanted a picture or a clip frame that was not there. */
  missing: string[];
}

export interface VideoNeed {
  src: string;
  clipS: number;
}

/**
 * Renders a FilmSpec at an instant. `renderAt(t)` is a pure function of (spec, assets, t): it reads no clock and no
 * random source, performs no I/O and awaits nothing. Anything slow (decoding a clip frame) is done earlier by
 * `videoNeeds(t)` + the asset loader.
 */
export class FilmRenderer {
  readonly timeline: Timeline;
  readonly lang: Lang;
  readonly #frame: { w: number; h: number };
  #bufferCur: Surface | null = null;

  constructor(
    readonly spec: FilmSpec,
    readonly opts: RendererOptions,
  ) {
    this.timeline = buildTimeline(spec);
    this.lang = opts.lang ?? spec.languages[0] ?? 'en';
    this.#frame = { w: spec.size.w, h: spec.size.h };
  }

  get totalMs(): number {
    return this.timeline.totalMs;
  }

  /** The clip frames `renderAt(tMs)` will want, one per visible video layer (current scene and the outgoing one). */
  videoNeeds(tMs: number): VideoNeed[] {
    const at = locate(this.timeline, tMs);
    if (!at) return [];
    const needs: VideoNeed[] = [];
    const collect = (ts: TimedScene, localMs: number) => {
      for (const layer of ts.scene.layers) {
        if (layer.kind !== 'video' || !layer.src || !layerVisible(layer, ts.scene, localMs)) continue;
        needs.push({ src: layer.src, clipS: clipTimeMs(layer.video, localMs - layer.startMs) / 1000 });
      }
    };
    collect(at.cur, at.localMs);
    const tr = this.#transitionOf(at.cur, at.localMs, at.prev !== null);
    if (at.prev && tr?.active) collect(at.prev, at.prevLocalMs!);
    return needs;
  }

  #transitionOf(cur: TimedScene, localMs: number, hasPrev: boolean) {
    const { kind, ms } = cur.scene.transitionIn;
    const f = hasPrev ? transitionFrame(kind, ms, localMs) : openingFrame(kind, ms, localMs);
    return f.active ? f : null;
  }

  renderAt(tMs: number): FrameInfo {
    const { surface } = this.opts;
    const { ctx } = surface;
    const at = locate(this.timeline, tMs);
    const info: FrameInfo = {
      tMs, sceneId: null, sceneIndex: -1, localMs: 0, camera: { x: 0, y: 0, zoom: 1, rotDeg: 0 }, transition: null, layers: [], missing: [],
    };
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, surface.width, surface.height);
    ctx.restore();
    if (!at) return info;

    const cur = at.cur;
    info.sceneId = cur.scene.id;
    info.sceneIndex = cur.index;
    info.localMs = at.localMs;
    const tr = this.#transitionOf(cur, at.localMs, at.prev !== null);
    info.transition = tr ? { kind: cur.scene.transitionIn.kind, progress: tr.progress } : null;

    if (!tr) {
      this.#withDesignSpace(ctx, () => this.#scene(ctx, cur, at.localMs, info, true));
    } else {
      // the outgoing scene underneath (none for the film's first scene)
      if (at.prev && tr.outgoing > 0) {
        this.#withDesignSpace(ctx, () => this.#scene(ctx, at.prev!, at.prevLocalMs!, info, false));
      }
      if (tr.incoming >= 1) {
        this.#withDesignSpace(ctx, () => this.#scene(ctx, cur, at.localMs, info, true));
      } else if (tr.incoming > 0) {
        // the incoming scene into a buffer, then over the outgoing at its alpha
        const buf = this.#buffer();
        buf.ctx.save();
        buf.ctx.setTransform(1, 0, 0, 1, 0, 0);
        buf.ctx.clearRect(0, 0, buf.width, buf.height);
        buf.ctx.restore();
        this.#withDesignSpace(buf.ctx, () => this.#scene(buf.ctx, cur, at.localMs, info, true));
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = tr.incoming;
        ctx.drawImage(buf.canvas as CanvasImageSource, 0, 0);
        ctx.restore();
      }
      if (tr.black > 0) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = tr.black;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, surface.width, surface.height);
        ctx.restore();
      }
    }

    if (this.opts.captions && this.opts.captions !== 'off') {
      const sentence = activeSentence(cur.scene, at.localMs);
      if (sentence) {
        const text = sentenceText(sentence, this.lang);
        this.#withDesignSpace(ctx, () => {
          drawCaption(ctx, text, this.#frame, {
            karaoke: this.opts.captions === 'karaoke' ? { words: wordTimings(text, sentence.startMs, sentence.endMs), localMs: at.localMs } : undefined,
          });
        });
      }
    }
    return info;
  }

  #buffer(): Surface {
    this.#bufferCur ??= this.opts.makeSurface(this.opts.surface.width, this.opts.surface.height);
    return this.#bufferCur;
  }

  /** Scale the context from design pixels (spec.size) to the surface's pixels for the duration of `fn`. */
  #withDesignSpace(ctx: CanvasRenderingContext2D, fn: () => void): void {
    ctx.save();
    ctx.setTransform(this.opts.surface.width / this.#frame.w, 0, 0, this.opts.surface.height / this.#frame.h, 0, 0);
    fn();
    ctx.restore();
  }

  /** One scene at its local time: a black base, every visible layer bottom to top, then Masia. */
  #scene(ctx: CanvasRenderingContext2D, ts: TimedScene, localMs: number, info: FrameInfo, record: boolean): void {
    const scene: Scene = ts.scene;
    const frame = this.#frame;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, frame.w, frame.h);
    const cam = sampleCamera(scene.camera.keys, localMs);
    if (record) info.camera = cam;
    for (const layer of scene.layers) {
      if (!layerVisible(layer, scene, localMs)) continue;
      const alpha = this.#layerAlpha(layer, scene, localMs);
      if (alpha <= 0) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = layer.blend === 'screen' ? 'screen' : layer.blend === 'multiply' ? 'multiply' : 'source-over';
      applyLayerView(ctx, layerView(cam, layer.z, frame), frame);
      const ok = this.#drawLayer(ctx, layer, localMs);
      ctx.restore();
      if (record) (ok ? info.layers : info.missing).push(layer.id);
    }
    if (this.opts.masia !== false && scene.masia) {
      const speaking = activeSentence(scene, localMs) !== null;
      drawMasia(ctx, scene.masia, localMs, frame, speaking);
    }
  }

  /** Layer opacity with its optional fades (`params.fadeInMs`, `params.fadeOutMs`, measured at the layer's own ends). */
  #layerAlpha(layer: Layer, scene: Scene, localMs: number): number {
    const fadeIn = num(layer.params, 'fadeInMs', 0);
    const fadeOut = num(layer.params, 'fadeOutMs', 0);
    let a = layer.opacity;
    if (fadeIn > 0) a *= clamp01((localMs - layer.startMs) / fadeIn);
    // a layer that runs to the end of the scene fades out at the scene's end, not at its own endMs
    if (fadeOut > 0 && layer.endMs < scene.durMs) a *= clamp01((layer.endMs - localMs) / fadeOut);
    return a;
  }

  /** Draw one layer in design space with the camera applied. False when its picture is missing (a placeholder is drawn). */
  #drawLayer(ctx: CanvasRenderingContext2D, layer: Layer, localMs: number): boolean {
    const { w, h } = this.#frame;
    const layerMs = localMs - layer.startMs;
    switch (layer.kind) {
      case 'procedural': {
        const gen = layer.generator ? GENERATORS[layer.generator] : undefined;
        if (!gen) return this.#placeholder(ctx, layer, `unknown generator: ${layer.generator ?? '(none)'}`);
        gen({ ctx, area: areaOf(w, h), params: layer.params, layerId: layer.id, tMs: layerMs });
        return true;
      }
      case 'image': {
        const img = layer.src ? this.opts.assets.image(layer.src) : null;
        if (!img) return this.#placeholder(ctx, layer, layer.src ?? 'image: no src');
        const r = fitRect(img.width, img.height, w, h, layer.fit ?? 'cover');
        ctx.drawImage(img.source, r.x, r.y, r.w, r.h);
        return true;
      }
      case 'video': {
        const clipS = clipTimeMs(layer.video, layerMs) / 1000;
        const img = layer.src ? this.opts.assets.videoFrame(layer.src, clipS) : null;
        if (!img) return this.#placeholder(ctx, layer, layer.src ?? 'video: no src');
        const r = fitRect(img.width, img.height, w, h, layer.fit ?? 'cover');
        ctx.drawImage(img.source, r.x, r.y, r.w, r.h);
        return true;
      }
      case 'text':
        drawTextLayer(ctx, layer, this.lang, this.#frame);
        return true;
    }
  }

  /** A hatched card naming what is missing: a spec with absent media still renders, and says so on screen. */
  #placeholder(ctx: CanvasRenderingContext2D, layer: Layer, what: string): false {
    const { w, h } = this.#frame;
    ctx.fillStyle = '#1b1f2e';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = -h; x < w; x += 48) {
      ctx.moveTo(x, h);
      ctx.lineTo(x + h, 0);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = `${Math.round(h * 0.03)}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${layer.id} (${what})`, w / 2, h / 2);
    return false;
  }
}
