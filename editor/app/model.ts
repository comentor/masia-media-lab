/** Pure helpers the components share; no React in here, so they are unit-tested in node. */
import { artifactUsers, resolveTime, roundTo, sampleCamera, sceneSpans, totalDurationMs, type ArtifactUser, type FilmSpec, type Layer, type NeuralRun, type Scene, type Sentence } from '@masia-media-lab/spec';
import type { LogEntry } from '@masia-media-lab/studio-tools';
import { soundSource } from '../src/footage';
import type { ParamSchema } from './api';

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
  // a parked layer is kept with the scene but never drawn: it is not on screen
  return scene.layers.filter((l) => !l.parked && localMs >= l.startMs && localMs < l.endMs);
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

/** The preview's corner label: the scene, and the layer on top at the moment, or that the preview is still loading what it draws. */
export function stageLabel(moment: Moment, loading: boolean): string {
  if (moment.inPause) return `${moment.scene.id} · pause`;
  if (loading) return `${moment.scene.id} · loading…`;
  const top = topFirst(activeLayers(moment.scene, moment.localMs))[0];
  return top ? `${moment.scene.id} · ${top.id}` : moment.scene.id;
}

/**
 * The language the caption of the line spoken at the moment is shown in, when the picked one has no text for it: the player shows
 * the first language the line has (player `sentenceText`). Null when the line has the picked language, or no line is spoken.
 */
export function captionFallback(moment: Moment, lang: string): { sentenceId: string; shown: string } | null {
  if (moment.inPause) return null;
  const s = activeSentence(moment.scene, moment.localMs);
  if (!s || s.text[lang] !== undefined) return null;
  const shown = Object.keys(s.text)[0];
  return shown ? { sentenceId: s.id, shown } : null;
}

/** The Narration header: the lines, and only the languages they have text in; the picked one is named when it has none. */
export function narrationHeader(scene: Scene, lang: string, languages: readonly string[]): string {
  const lines = `${scene.sentences.length} lines`;
  const order = [...new Set([lang, ...languages, ...scene.sentences.flatMap((s) => Object.keys(s.text))])];
  const withText = order.filter((l) => scene.sentences.some((s) => (s.text[l] ?? '').trim() !== ''));
  if (withText.length === 0) return `${lines} · no text`;
  const names = withText.map(langName).join(', ');
  return withText.includes(lang) ? `${lines} · ${names}` : `${lines} · ${names} · no ${langName(lang)} text`;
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

/** The URL the preview's sound of a source is played from: the published cut's smallest file (the same sound in every rung). */
export const soundUrl = (src: string): string => mediaUrl(soundSource(src));

export function bytesText(bytes: number): string {
  if (bytes >= 1 << 20) return `${(bytes / (1 << 20)).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${bytes} B`;
}

/** An artifact the page can show as a picture: an image or a texture in a format the browser draws. */
export function isPictureSrc(a: { kind: string; src: string }): boolean {
  return (a.kind === 'image' || a.kind === 'texture') && /\.(png|jpe?g|webp|gif|avif|svg)(\?.*)?$/i.test(a.src);
}

/** The part of an engine's JSON Schema the page reads: which params name an artifact, their defaults, and what the engine reads by itself. */
interface EngineProps {
  properties?: Record<string, { artifact?: true | string[]; default?: unknown }>;
  reads?: readonly string[];
}

/**
 * Who in a scene uses an artifact, as the inspector lists them: the spec's own answer (`artifactUsers`, the one
 * `studio_artifacts_get` and the detach refusal give: a layer by a param or as the engine the artifact is part of, a neural pass or
 * the keyframes by their control pack, a voice take, an effect, the film's bed), plus a layer whose engine's default for an artifact
 * param names it, and a layer whose engine reads it by itself (`reads`), both read from the engine schema the server sent (the page
 * does not register the engines the spec would ask).
 */
export function artifactUsersOf(scene: Scene, artifactId: string, engines: Record<string, EngineProps>, film?: Pick<FilmSpec, 'bed'>): string[] {
  const users = usersOf(scene, artifactId, engines, film);
  const out: string[] = [];
  for (const layer of scene.layers) {
    const mine = users.filter((u) => u.layerId === layer.id);
    const named = [
      ...(mine.some((u) => u.draws) ? ['draws it'] : []),
      ...mine.filter((u) => u.param).map((u) => (u.explicit === false ? `${u.param} by default` : u.param!)),
      ...(mine.some((u) => u.engine) ? ['its engine'] : []),
      ...(mine.some((u) => u.reads) ? ['its engine reads it'] : []),
    ];
    if (named.length > 0) out.push(`${layer.id} (${named.join(', ')})`);
  }
  for (const u of users) {
    if (u.layerId) continue;
    if (u.neuralId) out.push(`neural ${u.neuralId}`);
    else if (u.keyframes) out.push('keyframes (control pack)');
    else if (u.takeId) out.push(`${langName(u.lang ?? '')} take ${u.takeId} ${u.sentenceId ? `of ${u.sentenceId}` : '(whole scene)'}`);
    else if (u.sfxId) out.push(`effect ${u.sfxId}`);
    else if (u.bed) out.push("the film's music bed");
  }
  return out;
}

/**
 * The layers of a scene that use an artifact (the same users {@link artifactUsersOf} names), in stack order, the playing ones
 * first: the layer a click on the artifact selects is the first.
 */
export function artifactLayersOf(scene: Scene, artifactId: string, engines: Record<string, EngineProps>): string[] {
  const ids = new Set(usersOf(scene, artifactId, engines).flatMap((u) => (u.layerId ? [u.layerId] : [])));
  const layers = scene.layers.filter((l) => ids.has(l.id));
  return [...layers.filter((l) => !l.parked), ...layers.filter((l) => l.parked)].map((l) => l.id);
}

/** The generators of the engine layers that use an artifact: whose viewer the artifact opens. */
export function artifactGeneratorsOf(scene: Scene, artifactId: string, engines: Record<string, EngineProps>): string[] {
  const ids = new Set(artifactLayersOf(scene, artifactId, engines));
  return [...new Set(scene.layers.filter((l) => ids.has(l.id) && l.generator).map((l) => l.generator!))];
}

function usersOf(scene: Scene, artifactId: string, engines: Record<string, EngineProps>, film?: Pick<FilmSpec, 'bed'>): ArtifactUser[] {
  const users: ArtifactUser[] = artifactUsers(scene, artifactId, film);
  for (const layer of scene.layers) {
    const props = layer.generator ? engines[layer.generator]?.properties ?? {} : {};
    for (const [name, p] of Object.entries(props)) {
      if (p.artifact === undefined || layer.params?.[name] !== undefined || p.default !== artifactId) continue;
      if (!users.some((u) => u.layerId === layer.id && u.param === name)) users.push({ layerId: layer.id, param: name, explicit: false });
    }
  }
  const isArtifact = (scene.artifacts ?? []).some((a) => a.id === artifactId);
  for (const layer of scene.layers) {
    if (!isArtifact || !layer.generator || !engines[layer.generator]?.reads?.includes(artifactId)) continue;
    if (!users.some((u) => u.layerId === layer.id)) users.push({ layerId: layer.id, reads: true });
  }
  return users;
}

/**
 * The value a param has in the film the draft was opened from (`base`: that film's params of the layer), and where it comes from:
 * the film sets it, or leaves it to the engine's default. What a reset puts back, and what a param counts as changed against.
 */
export function filmValueOf(name: string, schema: Pick<ParamSchema, 'default'>, base: Readonly<Record<string, unknown>> | undefined): { value: unknown; from: 'film' | 'engine' } {
  return base && Object.hasOwn(base, name) ? { value: base[name], from: 'film' } : { value: schema.default, from: 'engine' };
}

/** The `params` patch a reset writes: the film's own value, alone; a param the film does not set is cleared to the engine default. */
export function resetPatch(name: string, base: Readonly<Record<string, number | string | boolean>> | undefined): Record<string, number | string | boolean | null> {
  return { [name]: base && Object.hasOwn(base, name) ? base[name]! : null };
}

/** Whether a param of the draft (`explicit`: what the layer sets, if anything) is not what the film it was opened from has. */
export function paramChanged(explicit: unknown, name: string, schema: Pick<ParamSchema, 'default'>, base: Readonly<Record<string, unknown>> | undefined): boolean {
  const now = explicit !== undefined ? explicit : schema.default;
  return JSON.stringify(now) !== JSON.stringify(filmValueOf(name, schema, base).value);
}

/**
 * The `params` patch a hand edit of one engine param writes: the param, and what the engine's schema says a hand edit of it also
 * sets (`alsoSet` in its metadata: the sphere's `open` also writes `openAtS: -1`, or its ramp would take the petals to 1 anyway).
 * A reset (null) writes the param alone.
 */
export function paramPatch(
  name: string,
  value: number | string | boolean | null,
  schema: Pick<ParamSchema, 'alsoSet' | 'default'> | undefined,
): Record<string, number | string | boolean | null> {
  const also = value === null ? {} : (schema?.alsoSet ?? {});
  const out: Record<string, number | string | boolean | null> = {};
  for (const [k, v] of Object.entries(also)) if (k !== name && (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')) out[k] = v;
  out[name] = value;
  return out;
}

/** The value a param field shows: the layer's own, else the engine's default. */
export function paramValueOf(explicit: number | string | boolean | undefined, schema: { default?: unknown }): number | string | boolean | undefined {
  if (explicit !== undefined) return explicit;
  const d = schema.default;
  return typeof d === 'number' || typeof d === 'string' || typeof d === 'boolean' ? d : undefined;
}

/** A time code the transport shows: minutes, seconds and hundredths, `01:07.40`. */
export function timecode(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10));
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(Math.floor(cs / 6000))}:${pad(Math.floor((cs % 6000) / 100))}.${pad(cs % 100)}`;
}

/** Milliseconds as a seconds field shows them: up to two decimals, no trailing zeros (`19.28`, `5`). */
export const secText = (ms: number): string => String(Number((ms / 1000).toFixed(2)));

/** A language code as people read it (`en` → English); the code itself when the browser does not know it. */
export function langName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

const KIND_WORD: Record<Layer['kind'], string> = { procedural: 'Engine', image: 'Picture', video: 'Video', text: 'Text' };

/** What a layer is, in a few words: `Engine · sphere`, `Video · cut.mp4`, `Text · “Hello”`. */
export function layerWhat(layer: Layer): string {
  if (layer.kind === 'procedural') return `${KIND_WORD.procedural} · ${layer.generator ?? '?'}`;
  if (layer.kind === 'text') return `${KIND_WORD.text} · “${Object.values(layer.text?.value ?? {})[0] ?? ''}”`;
  return `${KIND_WORD[layer.kind]} · ${basenameOf(layer.src)}`;
}

/** Layers top first, the way a stack is read: the highest z, and among equals the one drawn last. */
export function topFirst(layers: readonly Layer[]): Layer[] {
  return layers.map((l, i) => ({ l, i })).sort((a, b) => b.l.z - a.l.z || b.i - a.i).map(({ l }) => l);
}

/** A picture to show for a scene in the list: its first still layer, else a still on its shelf. */
export function sceneThumb(scene: Scene): string | null {
  const still = (src: string | undefined): boolean => src !== undefined && isPictureSrc({ kind: 'image', src });
  return scene.layers.find((l) => l.kind === 'image' && still(l.src))?.src ?? scene.shelf.find((r) => r.kind === 'image' && still(r.src))?.src ?? null;
}

/** A camera key at scene time `tMs` with the framing the camera has there now; null when a key is already there. */
export function cameraKeyAt(scene: Scene, tMs: number): { tMs: number; x: number; y: number; zoom: number } | null {
  const at = Math.max(0, Math.min(scene.durMs, Math.round(tMs)));
  if (scene.camera.keys.some((k) => k.tMs === at)) return null;
  const cam = sampleCamera(scene.camera, at);
  return { tMs: at, x: roundTo(cam.x, 0.001), y: roundTo(cam.y, 0.001), zoom: roundTo(cam.zoom, 0.001) };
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

// ── neural passes ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Frames of a run under their bar: under each frame's own bar when the run read it, else under the fixed bar (what the gate counts). */
export const framesUnder = (run: Pick<NeuralRun, 'gates'>): number => run.gates.shape.failedFramesRelative ?? run.gates.shape.failedFrames;

/** A run passes when its shapes held and its flicker did not fail; the sky is read, never judged (neural/README.md). */
export const neuralRunPassed = (run: Pick<NeuralRun, 'gates'>): boolean => run.gates.shape.status === 'PASS' && run.gates.flicker?.status !== 'FAIL';

/** Better first: fewer frames under the bar, then the higher worst-frame correlation. */
const better = (a: NeuralRun, b: NeuralRun): number => framesUnder(a) - framesUnder(b) || b.gates.shape.worstCorrelation - a.gates.shape.worstCorrelation;

const steered = (r: NeuralRun): boolean => r.control !== undefined && r.control !== 'none';

/**
 * The two runs to compare: one steered by the pack and one made without control (`control: "none"`). A pair with the same model and
 * seed is preferred (then the difference is the control alone, `same: true`); among those, the best steered run. Null without both kinds.
 */
export function neuralPair(runs: readonly NeuralRun[]): { steered: NeuralRun; bare: NeuralRun; same: boolean } | null {
  const bare = runs.filter((r) => r.control === 'none');
  const led = runs.filter(steered);
  if (bare.length === 0 || led.length === 0) return null;
  const twins = led
    .flatMap((s) => bare.filter((b) => b.model === s.model && b.seed === s.seed).map((b) => ({ steered: s, bare: b })))
    .sort((x, y) => better(x.steered, y.steered) || better(x.bare, y.bare));
  if (twins[0]) return { ...twins[0], same: true };
  return { steered: [...led].sort(better)[0]!, bare: [...bare].sort(better)[0]!, same: false };
}

/** Model names cut to what tells them apart (`wan2.2-fun-control-14b`, `wan2.2-fun-control-5b` → `14b`, `5b`); one model keeps its name. */
export function shortModels(models: readonly string[]): Map<string, string> {
  const names = [...new Set(models)];
  const out = new Map(names.map((m) => [m, m] as [string, string]));
  if (names.length < 2) return out;
  let prefix = names[0]!;
  for (const m of names) while (!m.startsWith(prefix)) prefix = prefix.slice(0, -1);
  const cut = Math.max(...['-', '_', '/', '.', ' ', ':'].map((c) => prefix.lastIndexOf(c))) + 1;
  for (const m of names) out.set(m, m.slice(cut) || m);
  return out;
}

const PARAM_PATH = /^scenes\[([^\]]+)\]\.layers\[([^\]]+)\]\.(params|generator)(?:\.([^.[\]]+))?$/;

/**
 * The engine params of a scene the change log shows changed after draft `version` (what a control pack rendered at that version does
 * not know): `layer.param`, or `layer.params` when the whole set was added or removed, or `layer.generator`; each once, at its last
 * version. Only what the log still holds: an empty list does not mean nothing changed.
 */
export function paramChangesSince(log: readonly LogEntry[], sceneId: string, version: number): { name: string; version: number }[] {
  const out = new Map<string, number>();
  for (const e of log) {
    if (e.mode !== 'write' || e.version.to <= version) continue;
    for (const c of e.changes) {
      const m = PARAM_PATH.exec(c.path);
      if (!m || m[1] !== sceneId) continue;
      out.set(`${m[2]}.${m[4] ?? m[3]}`, e.version.to);
    }
  }
  return [...out].map(([name, v]) => ({ name, version: v })).sort((a, b) => a.version - b.version || (a.name < b.name ? -1 : 1));
}

/** A hash cut for a person to compare by eye. */
export const shortHash = (h: string): string => h.slice(0, 12);
