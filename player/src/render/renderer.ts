import { isGeneratorId, layerFadeAt, layerPlaceAt, type PlaceState } from '@masia-media-lab/spec';
import { areaOf, drawGenerator, isEngineId, type GenEnv } from '../gen/index.ts';
import { applyLayerView, layerView, sampleCamera, type CameraState } from '../time/camera.ts';
import { clamp01 } from '../time/easing.ts';
import { clipTimeMs } from '../time/retime.ts';
import { layerVisible, resolveTime, totalDurationMs, type ResolvedTime } from '../time/timeline.ts';
import { openingFrame, transitionFrame, type TransitionFrame } from '../time/transitions.ts';
import type { FilmSpec, Lang, Layer, Scene } from '../types.ts';
import type { AssetView } from './assets.ts';
import { activeSentence, sentenceText, wordTimings } from './captions.ts';
import { CutOuts } from './cutout.ts';
import { fitRect } from './fit.ts';
import { drawMasia } from './masia.ts';
import type { Surface, SurfaceFactory } from './surface.ts';
import { drawCaption, drawTextLayer } from './text.ts';

/** Fade at each end of a text layer, ms. */
export const TEXT_FADE_MS = 300;

/** The language a film plays in: the one asked for, else the spec's first. Captions, text layers and the engines read it. */
export const playingLang = (spec: Pick<FilmSpec, 'languages'>, lang: Lang | undefined): Lang => lang ?? spec.languages[0] ?? 'en';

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
  /** Position among the scenes that play (0-based), -1 for an empty film. */
  sceneIndex: number;
  localMs: number;
  /** True while the scene's pause holds its last frame. */
  inPause: boolean;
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
  readonly totalMs: number;
  readonly lang: Lang;
  readonly #frame: { w: number; h: number };
  readonly #sceneById = new Map<string, Scene>();
  readonly #env: GenEnv;
  #bufferCur: Surface | null = null;
  readonly #cutOuts: CutOuts;

  constructor(
    readonly spec: FilmSpec,
    readonly opts: RendererOptions,
  ) {
    this.#cutOuts = new CutOuts(opts.makeSurface);
    this.totalMs = totalDurationMs(spec);
    this.lang = playingLang(spec, opts.lang);
    this.#frame = { w: spec.size.w, h: spec.size.h };
    for (const scene of spec.scenes) this.#sceneById.set(scene.id, scene);
    const { assets } = opts;
    this.#env = {
      cityShot: assets.cityShot ? (flight) => assets.cityShot!(flight) : undefined,
      engineShot: assets.engineShot ? (key) => assets.engineShot!(key) : undefined,
    };
  }

  /** Where film time `tMs` falls; times outside the film hold its first or last frame. Null for a film that plays nothing. */
  #resolve(tMs: number): ResolvedTime | null {
    if (this.totalMs <= 0) return null;
    return resolveTime(this.spec, Math.min(Math.max(tMs, 0), this.totalMs - 1));
  }

  /** The frame of the transition at this instant, or null when the incoming scene plays alone. */
  #transitionOf(at: ResolvedTime): TransitionFrame | null {
    const tr = at.transition;
    if (!tr) return null;
    const f = tr.fromSceneId ? transitionFrame(tr.kind, tr.progress) : openingFrame(tr.kind, tr.progress);
    return f.active ? f : null;
  }

  /** The clip frames `renderAt(tMs)` will want, one per visible video layer (current scene and the outgoing one). */
  videoNeeds(tMs: number): VideoNeed[] {
    const at = this.#resolve(tMs);
    if (!at) return [];
    const needs: VideoNeed[] = [];
    const collect = (scene: Scene, localMs: number) => {
      for (const layer of scene.layers) {
        if (layer.kind !== 'video' || !layer.src || !layerVisible(layer, scene, localMs)) continue;
        needs.push({ src: layer.src, clipS: clipTimeMs(layer.video, localMs - layer.startMs) / 1000 });
      }
    };
    collect(this.#sceneById.get(at.sceneId)!, at.localMs);
    const prev = at.transition?.fromSceneId ? this.#sceneById.get(at.transition.fromSceneId) : undefined;
    if (prev && this.#transitionOf(at)) collect(prev, at.transition!.fromLocalMs);
    return needs;
  }

  renderAt(tMs: number): FrameInfo {
    const { surface } = this.opts;
    const { ctx } = surface;
    const at = this.#resolve(tMs);
    const info: FrameInfo = {
      tMs, sceneId: null, sceneIndex: -1, localMs: 0, inPause: false, camera: { x: 0, y: 0, zoom: 1, rotDeg: 0 }, transition: null, layers: [], missing: [],
    };
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, surface.width, surface.height);
    ctx.restore();
    if (!at) return info;

    const cur = this.#sceneById.get(at.sceneId)!;
    info.sceneId = cur.id;
    info.sceneIndex = at.place - 1;
    info.localMs = at.localMs;
    info.inPause = at.inPause;
    const tr = this.#transitionOf(at);
    info.transition = tr && at.transition ? { kind: at.transition.kind, progress: tr.progress } : null;

    if (!tr || !at.transition) {
      this.#withDesignSpace(ctx, () => this.#scene(ctx, cur, at.localMs, info, true));
    } else {
      // the outgoing scene underneath, held on its last frame (none for the film's first scene)
      const prev = at.transition.fromSceneId ? this.#sceneById.get(at.transition.fromSceneId) : undefined;
      if (prev && tr.outgoing > 0) {
        this.#withDesignSpace(ctx, () => this.#scene(ctx, prev, at.transition!.fromLocalMs, info, false));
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
      const sentence = activeSentence(cur, at.localMs);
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
  #scene(ctx: CanvasRenderingContext2D, scene: Scene, localMs: number, info: FrameInfo, record: boolean): void {
    const frame = this.#frame;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, frame.w, frame.h);
    const cam = sampleCamera(scene.camera, localMs);
    if (record) info.camera = cam;
    for (const layer of scene.layers) {
      if (!layerVisible(layer, scene, localMs)) continue;
      const alpha = this.#layerAlpha(layer, scene, localMs);
      if (alpha <= 0) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = layer.blend === 'screen' ? 'screen' : layer.blend === 'multiply' ? 'multiply' : 'source-over';
      applyLayerView(ctx, layerView(cam, layer), frame);
      const ok = this.#drawLayer(ctx, layer, localMs, scene);
      ctx.restore();
      if (record) (ok ? info.layers : info.missing).push(layer.id);
    }
    if (this.opts.masia !== false && scene.masia) {
      const speaking = activeSentence(scene, localMs) !== null;
      drawMasia(ctx, scene.masia, localMs, frame, speaking);
    }
  }

  /**
   * Layer opacity: its own, times its fades and its place keys' opacity. Pictures and generators otherwise appear and disappear exactly
   * where the spec says. Text layers get a short
   * fade at both ends (a title that pops on and off reads as a glitch); a text layer that runs to the end of its
   * scene does not fade out, so it can carry through the pause and the transition.
   */
  #layerAlpha(layer: Layer, scene: Scene, localMs: number): number {
    const layerMs = localMs - layer.startMs;
    let a = layer.opacity * layerFadeAt(layer, layerMs) * (layerPlaceAt(layer, layerMs)?.opacity ?? 1);
    if (layer.kind === 'text') {
      a *= clamp01((localMs - layer.startMs) / TEXT_FADE_MS);
      if (layer.endMs < scene.durMs) a *= clamp01((layer.endMs - localMs) / TEXT_FADE_MS);
    }
    return a;
  }

  /**
   * Draw one layer in design space with the camera applied. False when its picture is missing (a placeholder is drawn), or when it
   * is a scene engine's layer and its engine is not there (nothing is drawn: the layers under it, the scene's still, stay visible).
   */
  #drawLayer(ctx: CanvasRenderingContext2D, layer: Layer, localMs: number, scene: Scene): boolean {
    const { w, h } = this.#frame;
    const layerMs = localMs - layer.startMs;
    switch (layer.kind) {
      case 'procedural': {
        if (!layer.generator || !drawGenerator(layer.generator, ctx, areaOf(w, h), layer.params, layerMs, this.#env, scene.artifacts)) {
          if (isEngineId(layer.generator)) return false;
          return this.#placeholder(ctx, layer, isGeneratorId(layer.generator) ? `${layer.generator}: nothing to draw it with` : `unknown generator: ${layer.generator ?? '(none)'}`);
        }
        return true;
      }
      case 'image':
      case 'video': {
        const img = !layer.src
          ? null
          : layer.kind === 'image'
            ? this.opts.assets.image(layer.src)
            : this.opts.assets.videoFrame(layer.src, clipTimeMs(layer.video, layerMs) / 1000);
        // a masked layer is a window onto part of its picture: without the picture it shows nothing, not a card over the frame
        if (!img) return layer.mask ? false : this.#placeholder(ctx, layer, layer.src ?? `${layer.kind}: no src`);
        return this.#drawPicture(ctx, img.source, img.width, img.height, layer, layerMs);
      }
      case 'text':
        drawTextLayer(ctx, layer, this.lang, this.#frame);
        return true;
    }
  }

  /**
   * A picture or clip frame: placed (its centre and height in frame fractions, its width from its own aspect, turned about its centre)
   * when the layer has a place, else fitted to the frame by `fit`. A layer with a key or a mask draws its cut-out (`cutout.ts`) over
   * the part of that rectangle it covers. False when the cut-out has no mask picture to cut with.
   */
  #drawPicture(ctx: CanvasRenderingContext2D, source: CanvasImageSource, mw: number, mh: number, layer: Layer, layerMs: number): boolean {
    const { w, h } = this.#frame;
    let pic: CanvasImageSource = source;
    let part = { x: 0, y: 0, w: 1, h: 1 };
    if (layer.key || layer.mask) {
      const cut = this.#cutOuts.cut(source, mw, mh, layer, (src) => this.opts.assets.image(src));
      if (!cut) return false;
      pic = cut.source;
      part = cut.region;
    }
    const p: PlaceState | null = layerPlaceAt(layer, layerMs);
    if (!p) {
      const r = fitRect(mw, mh, w, h, layer.fit ?? 'cover');
      ctx.drawImage(pic, r.x + part.x * r.w, r.y + part.y * r.h, part.w * r.w, part.h * r.h);
      return true;
    }
    const ph = p.h * h;
    const pw = mh > 0 ? (ph * mw) / mh : ph;
    if (p.rotDeg !== 0) {
      ctx.translate(p.cx * w, p.cy * h);
      ctx.rotate((p.rotDeg * Math.PI) / 180);
      ctx.drawImage(pic, -pw / 2 + part.x * pw, -ph / 2 + part.y * ph, part.w * pw, part.h * ph);
      return true;
    }
    ctx.drawImage(pic, p.cx * w - pw / 2 + part.x * pw, p.cy * h - ph / 2 + part.y * ph, part.w * pw, part.h * ph);
    return true;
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
