/** Pure helpers the components share; no React in here, so they are unit-tested in node. */
import { resolveTime, roundTo, sampleCamera, sceneSpans, totalDurationMs, type FilmSpec, type Layer, type Scene, type Sentence } from '@masia-media-lab/spec';

export { sceneSpans, totalDurationMs };

export const seconds = (ms: number): string => `${(ms / 1000).toFixed(ms >= 100_000 ? 0 : 1)} s`;

export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Move `ids[from]` to index `to`; returns the new order (the input is not touched). */
export function moveId(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return next;
  next.splice(to, 0, moved);
  return next;
}

/** Layers on screen at scene-local time `localMs`, bottom to top. */
export function activeLayers(scene: Scene, localMs: number): Layer[] {
  return scene.layers.filter((l) => localMs >= l.startMs && localMs < l.endMs);
}

export function activeSentence(scene: Scene, localMs: number): Sentence | undefined {
  return scene.sentences.find((s) => localMs >= s.startMs && localMs < s.endMs);
}

export interface Moment {
  scene: Scene;
  localMs: number;
  inPause: boolean;
}

/** The scene and scene-local time at film time `tMs`; null outside the film. */
export function momentAt(spec: FilmSpec, tMs: number): Moment | null {
  const at = resolveTime(spec, tMs);
  if (!at) return null;
  const scene = spec.scenes.find((s) => s.id === at.sceneId);
  return scene ? { scene, localMs: at.localMs, inPause: at.inPause } : null;
}

/** Film time of the start of scene `id`, or null when it is parked (the film does not play it). */
export function startOf(spec: FilmSpec, id: string): number | null {
  return sceneSpans(spec).find((s) => s.sceneId === id)?.startMs ?? null;
}

export function pickLang(text: Record<string, string>, languages: readonly string[]): string {
  for (const lang of languages) if (text[lang] !== undefined) return text[lang] as string;
  return Object.values(text)[0] ?? '';
}

export function basenameOf(src: string | undefined): string {
  if (!src) return '';
  return src.split(/[\\/]/).pop() ?? src;
}

/** The URL the page loads a film's media from: an absolute URL as it is, a path relative to the film file under /media/. */
export function mediaUrl(src: string): string {
  return /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('/') ? src : `/media/${src.split(/[\\/]/).map(encodeURIComponent).join('/')}`;
}

export function bytesText(bytes: number): string {
  if (bytes >= 1 << 20) return `${(bytes / (1 << 20)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** An artifact the page can show as a picture: an image or a texture in a format the browser draws. */
export function isPictureSrc(a: { kind: string; src: string }): boolean {
  return (a.kind === 'image' || a.kind === 'texture') && /\.(png|jpe?g|webp|gif|avif|svg)(\?.*)?$/i.test(a.src);
}

/** The part of an engine's JSON Schema the page reads: which params name an artifact, and their defaults. */
interface EngineProps {
  properties?: Record<string, { artifact?: true | string[]; default?: unknown }>;
}

/**
 * Who in a scene uses an artifact, as the inspector lists them: a layer whose param names it (or whose engine's default for an
 * artifact param does), a neural pass made from it. The same answer `studio_artifacts_get` gives, from what the page has.
 */
export function artifactUsersOf(scene: Scene, artifactId: string, engines: Record<string, EngineProps>): string[] {
  const out: string[] = [];
  for (const layer of scene.layers) {
    const props = layer.generator ? engines[layer.generator]?.properties ?? {} : {};
    const params = layer.params ?? {};
    const named = Object.entries(params).filter(([, v]) => v === artifactId).map(([k]) => k);
    for (const [name, p] of Object.entries(props)) {
      if (p.artifact !== undefined && params[name] === undefined && p.default === artifactId) named.push(`${name} by default`);
    }
    if (named.length > 0) out.push(`${layer.id} (${named.join(', ')})`);
  }
  for (const n of scene.neural ?? []) if (n.controlPack === artifactId) out.push(`neural ${n.id}`);
  return out;
}

/** The value a param field shows: the layer's own, else the engine's default. */
export function paramValueOf(explicit: number | string | boolean | undefined, schema: { default?: unknown }): number | string | boolean | undefined {
  if (explicit !== undefined) return explicit;
  const d = schema.default;
  return typeof d === 'number' || typeof d === 'string' || typeof d === 'boolean' ? d : undefined;
}

/**
 * A camera key to add: in the middle of the longest stretch without one (from the scene start, between keys, to the scene end),
 * with the framing the camera has there now, so adding it changes nothing until it is edited.
 */
export function newCameraKey(scene: Scene): { tMs: number; x: number; y: number; zoom: number } {
  const keys = scene.camera.keys;
  if (keys.length === 0) return { tMs: 0, x: 0, y: 0, zoom: 1 };
  const edges = [0, ...keys.map((k) => k.tMs), scene.durMs];
  let best = { from: 0, to: 0 };
  for (let i = 0; i + 1 < edges.length; i++) {
    const from = edges[i]!;
    const to = edges[i + 1]!;
    if (to - from > best.to - best.from) best = { from, to };
  }
  const tMs = Math.round((best.from + best.to) / 2);
  const at = sampleCamera(scene.camera, tMs);
  return { tMs, x: roundTo(at.x, 0.001), y: roundTo(at.y, 0.001), zoom: roundTo(at.zoom, 0.001) };
}
