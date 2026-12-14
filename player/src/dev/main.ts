import { frameAtMs, frameIndexAt } from '../time/frame-grid.ts';
import { PlaybackClock } from '../time/virtual-clock.ts';
import { sceneSpans } from '../time/timeline.ts';
import { loadCityWorld } from '../city.ts';
import { ENGINE_LOADERS } from '../engines.ts';
import { loadSpec } from '../load.ts';
import { FilmPlayer } from '../player.ts';
import type { FilmSpec } from '../types.ts';

/**
 * The dev page: plays a spec with a scrubber. This file is the one place that reads the wall clock (the rAF timestamp),
 * and it does so only to turn real time into a film time handed to `renderAt`.
 */
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const DEFAULT_SPEC = '/repo/spec/examples/lore-short.json';
const FALLBACK_SPEC = '/repo/player/test/fixtures/mini.json';

async function pickSpec(): Promise<{ spec: FilmSpec; url: string }> {
  const wanted = params.get('spec') ?? DEFAULT_SPEC;
  for (const url of [wanted, FALLBACK_SPEC]) {
    try {
      const { spec } = await loadSpec(url);
      return { spec, url: new URL(url, location.href).href };
    } catch (err) {
      if (url === FALLBACK_SPEC || params.has('spec')) throw err;
    }
  }
  throw new Error(`no spec at ${wanted}`);
}

async function main(): Promise<void> {
  const status = $('status');
  const { spec, url } = await pickSpec();
  const canvas = $<HTMLCanvasElement>('film');
  const player = await FilmPlayer.create({ spec, specUrl: url, canvas, scale: Number(params.get('scale') ?? 1), captions: 'karaoke', city: loadCityWorld, engines: ENGINE_LOADERS });
  const clock = new PlaybackClock(player.totalMs);
  const scrub = $<HTMLInputElement>('scrub');
  scrub.max = String(player.totalMs);
  $('title').textContent = `${spec.title} (${spec.size.w}x${spec.size.h} @ ${spec.fps} fps, ${(player.totalMs / 1000).toFixed(1)} s)`;
  if (player.assets.missing.size) {
    status.textContent = `missing media (placeholders drawn): ${[...player.assets.missing].join(', ')}`;
    status.className = 'err';
  }

  const langSel = $<HTMLSelectElement>('lang');
  for (const l of spec.languages) langSel.append(new Option(l, l));
  const scenesEl = $('scenes');
  for (const span of sceneSpans(spec)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = span.sceneId;
    b.title = `${spec.scenes[span.index]!.title} (${span.startMs} ms)`;
    b.style.flexGrow = String(Math.max(1, span.pauseEndMs - span.startMs));
    b.onclick = () => seek(span.startMs);
    scenesEl.append(b);
  }

  let lastDrawn = -1;
  let drawing = false;
  const hud = $('hud');
  async function draw(t: number): Promise<void> {
    if (drawing) return;
    drawing = true;
    try {
      // snap to the film's frame grid so the preview shows exactly what the export would capture
      const snapped = frameAtMs(frameIndexAt(t, spec.fps), spec.fps);
      if (snapped === lastDrawn) return;
      lastDrawn = snapped;
      await player.prepare(snapped);
      const info = player.renderAt(snapped);
      scrub.value = String(t);
      $('clock').textContent = `${Math.round(t)} / ${player.totalMs} ms`;
      [...scenesEl.children].forEach((el, i) => el.classList.toggle('on', i === info.sceneIndex));
      hud.innerHTML = [
        ['scene', `${info.sceneId ?? '-'} (local ${info.localMs} ms)`],
        ['frame', `${frameIndexAt(snapped, spec.fps)} @ ${snapped} ms`],
        ['camera', `x ${info.camera.x.toFixed(3)}  y ${info.camera.y.toFixed(3)}  zoom ${info.camera.zoom.toFixed(3)}  roll ${info.camera.rotDeg.toFixed(1)}`],
        ['transition', info.transition ? `${info.transition.kind} ${(info.transition.progress * 100).toFixed(0)}%` : 'none'],
        ['layers', info.layers.join(', ') || '-'],
        ['missing', info.missing.join(', ') || 'none'],
      ].map(([k, v]) => `<div>${k}: <b>${v}</b></div>`).join('');
    } finally {
      drawing = false;
    }
  }
  function seek(t: number): void {
    clock.seek(t);
    void draw(clock.filmMs);
  }

  function frame(wall: number): void {
    const t = clock.update(wall);
    void draw(t);
    $('play').textContent = clock.playing ? 'Pause' : 'Play';
    requestAnimationFrame(frame);
  }

  $('play').onclick = () => (clock.playing ? clock.pause() : clock.play());
  scrub.oninput = () => seek(Number(scrub.value));
  $<HTMLSelectElement>('speed').onchange = (e) => (clock.speed = Number((e.target as HTMLSelectElement).value));
  $<HTMLSelectElement>('captions').onchange = (e) => {
    player.renderer.opts.captions = (e.target as HTMLSelectElement).value as 'off' | 'sentence' | 'karaoke';
    lastDrawn = -1;
    seek(clock.filmMs);
  };
  langSel.onchange = () => {
    (player.renderer as { lang: string }).lang = langSel.value;
    lastDrawn = -1;
    seek(clock.filmMs);
  };
  $<HTMLInputElement>('masia').onchange = (e) => {
    player.renderer.opts.masia = (e.target as HTMLInputElement).checked;
    lastDrawn = -1;
    seek(clock.filmMs);
  };
  const t0 = Number(params.get('t') ?? 0);
  seek(t0);
  requestAnimationFrame(frame);
}

main().catch((e: unknown) => {
  const s = $('status');
  s.textContent = String(e);
  s.className = 'err';
});
