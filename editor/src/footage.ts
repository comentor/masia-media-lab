/**
 * Real footage under the film: the published English cut is one video, and each scene is a segment of it.
 *
 * The cut has a sidecar (`cut-en.2026-11-21c.json`): for each of the 12 pages (scenes) its start in the cut, its length, and
 * every spoken word with its start and end. Everything here is pure: the sidecar is passed in, nothing reads a file or the
 * network (that is footage-source.ts), so the mapping is tested offline.
 *
 *  - Each scene gets the cut as one `video` layer (id `cut`): the cut's URL, played at rate 1 from `inMs` = the page's start.
 *    The spec's own ops then do the editing: a split continues the second half at the source millisecond the first half
 *    reached, a reorder moves the layer with its scene, a park drops it, a retime changes its rate.
 *  - A scene that draws its own picture (a layer besides the still that is not parked: the lore film's published layers) keeps
 *    it, with its camera and its transition, and gets the cut parked on top: a reference to compare with. Turned on (clearing
 *    `parked`) it covers the scene with the published picture of the same moment. A scene with nothing but its still plays the
 *    cut, with the camera and the transition cleared, because the published picture already has its camera moves and cuts in it.
 *  - The layer's sound is the footage track of the film's sound (audioTimeline), so what is heard is what the picture shows.
 *    The cut's sound is its English narration: a scene with voice takes of its own keeps it muted and speaks with those.
 *  - A cut should not chop a word: {@link alignToWords} moves a sentence edge that falls inside a word to the word's edge,
 *    so a split before any sentence lands in the silence between two words.
 */
import { z } from 'zod';
import { resolveTime, videoSourceMs, type FilmSpec, type Scene } from '@masia-media-lab/spec';

export const FOOTAGE_BASE = 'https://media.masia.to/landing-video/story/';
export const CUT_NAME = 'cut-en.2026-11-21c';
/** The rungs the cut is published at, smallest first. There is no rung above 1080p and no HLS or DASH manifest. */
export const FOOTAGE_RUNGS = ['540p', '720p', '1080p'] as const;
export type FootageRung = (typeof FOOTAGE_RUNGS)[number];
/**
 * The rung a scene's layer names in the film file: the smallest, so a film file opens anywhere. The page draws the rung the
 * screen and the network can take ({@link pictureRung}) and falls back to this one when that rung cannot be opened.
 */
export const DEFAULT_RUNG: FootageRung = '540p';

/**
 * The published files as they are (ffprobe and HEAD, 2026-12-14): H.264 picture of that height, the whole file's bit rate, its
 * size. Every rung carries the same AAC sound (48 kHz stereo, 167 kb/s), so the preview's sound comes from the smallest file
 * whatever picture is drawn ({@link SOUND_RUNG}).
 */
export const RUNG_INFO: Readonly<Record<FootageRung, { height: number; fps: number; kbps: number; bytes: number }>> = {
  '540p': { height: 540, fps: 30, kbps: 1855, bytes: 62_281_519 },
  '720p': { height: 720, fps: 60, kbps: 3974, bytes: 133_369_626 },
  '1080p': { height: 1080, fps: 60, kbps: 6993, bytes: 234_683_293 },
};
export const SOUND_RUNG: FootageRung = '540p';

export const cutUrl = (rung: FootageRung = DEFAULT_RUNG): string => `${FOOTAGE_BASE}${CUT_NAME}.${rung}.mp4`;
export const CUE_URL = `${FOOTAGE_BASE}${CUT_NAME}.json`;

/** The rung a URL of the published cut is at; null for any other source. */
export function rungOfUrl(src: string): FootageRung | null {
  return FOOTAGE_RUNGS.find((r) => src === cutUrl(r)) ?? null;
}

/** The same cut at another rung; any other source as it is. */
export const atRung = (src: string, rung: FootageRung): string => (rungOfUrl(src) === null ? src : cutUrl(rung));

/** The preview's picture setting: the rung the screen and network can take, or one picked by hand. */
export type PictureQuality = 'auto' | FootageRung;
export const isPictureQuality = (v: unknown): v is PictureQuality => v === 'auto' || FOOTAGE_RUNGS.includes(v as FootageRung);

export interface ScreenAndNetwork {
  /** The height of the picture on the screen in device pixels: its CSS height times devicePixelRatio. */
  pixelHeight: number;
  /** `navigator.connection.downlink`, Mb/s, where the browser tells it (Chromium; it never says more than 10). */
  downlinkMbps?: number | undefined;
  /** `navigator.connection.saveData`: the person asked for less data. */
  saveData?: boolean | undefined;
  /** `navigator.connection.effectiveType`: `slow-2g`, `2g`, `3g` or `4g`. */
  effectiveType?: string | undefined;
}

/**
 * The rung for a screen and a network: the smallest whose picture is at least as tall as the picture on the screen, among those
 * the downlink can carry with the sound beside it; the tallest of those when none is tall enough. Data saving or a 2G/3G network
 * stays on the smallest. A browser that says nothing of its network is taken at its screen.
 */
export function pictureRung(s: ScreenAndNetwork): FootageRung {
  if (s.saveData || (s.effectiveType !== undefined && s.effectiveType !== '4g')) return DEFAULT_RUNG;
  const mbps = (r: FootageRung): number => (RUNG_INFO[r].kbps + (r === SOUND_RUNG ? 0 : RUNG_INFO[SOUND_RUNG].kbps)) / 1000;
  const carried = FOOTAGE_RUNGS.filter((r) => r === DEFAULT_RUNG || s.downlinkMbps === undefined || mbps(r) <= s.downlinkMbps);
  return carried.find((r) => RUNG_INFO[r].height >= s.pixelHeight) ?? carried[carried.length - 1]!;
}

/** The rung the page draws for a setting: `auto` is {@link pictureRung}. */
export const rungFor = (quality: PictureQuality, screen: ScreenAndNetwork): FootageRung => (quality === 'auto' ? pictureRung(screen) : quality);

/**
 * The film as the preview draws it at `rung`: every layer playing the published cut plays it at that rung (a parked one too, so
 * the page opens one file of the cut, not two). Only the page's copy changes: the film file keeps the rung it names.
 */
export function withRung(spec: FilmSpec, rung: FootageRung): FilmSpec {
  if (!spec.scenes.some((s) => s.layers.some((l) => l.kind === 'video' && l.src && atRung(l.src, rung) !== l.src))) return spec;
  return {
    ...spec,
    scenes: spec.scenes.map((scene) =>
      scene.layers.some((l) => l.kind === 'video' && l.src && atRung(l.src, rung) !== l.src)
        ? { ...scene, layers: scene.layers.map((l) => (l.kind === 'video' && l.src ? { ...l, src: atRung(l.src, rung) } : l)) }
        : scene,
    ),
  };
}

/** Where the preview's sound of a source comes from: the cut's smallest file (the same sound in every rung), any other source itself. */
export const soundSource = (src: string): string => atRung(src, SOUND_RUNG);

/** Whether a layer plays the published cut, at any rung, drawn or parked. */
const isCut = (l: Scene['layers'][number]): boolean => l.kind === 'video' && l.src !== undefined && rungOfUrl(l.src) !== null;

/**
 * Whether a layer is a window onto part of the published cut (a cut layer with a mask): the lore film's `masia` layers show the cut
 * only in a disc around Masia's seat. A window is not a scene's footage: its sound is not the scene's, it does not fill the frame,
 * and without its picture it draws nothing rather than the scene's still. A scene's own masked clip (a page flip cut out by its
 * matte, the world seen through the porthole) stays that scene's footage.
 */
const isWindow = (l: Scene['layers'][number]): boolean => isCut(l) && l.mask !== undefined;

/**
 * Whether a scene draws the published cut over its frame: a cut layer of it that is neither parked nor a window, in a scene that is
 * played. A scene that draws its own published layers with the cut parked on top (every lore scene, as the editor opens it) does
 * not: what is on the screen there is the scene's own clips and pictures, each published as one file, with no rung to pick, and
 * Masia's window onto the cut at the rung the film names (the page's setting moves it with the cut once a cut is on the screen).
 */
export const sceneShowsCut = (scene: Scene): boolean => !scene.parked && scene.layers.some((l) => isCut(l) && !l.parked && !isWindow(l));

/** Whether the preview draws the published cut anywhere: only then does the quality setting pick a download. */
export const playsCut = (spec: FilmSpec): boolean => spec.scenes.some(sceneShowsCut);

/**
 * Whether the film has the published cut as a scene's footage at all, drawn or parked: the page then shows the Quality control, and
 * says when it has nothing to pick. Masia's windows onto the cut do not count: alone they leave nothing to pick.
 */
export const namesCut = (spec: FilmSpec): boolean => spec.scenes.some((s) => s.layers.some((l) => isCut(l) && !isWindow(l)));

/** The id of the video layer a footage scene carries, and of the still it replaced on the scene's shelf. */
export const CUT_LAYER_ID = 'cut';
export const STILL_LAYER_ID = 'still';

const ms = z.number().int().min(0);
const WordSchema = z.object({ text: z.string(), startMs: ms, endMs: ms });
const PageSchema = z.object({
  blockId: z.string(),
  /** Where the page starts in the cut. Word times below are relative to this. */
  startMs: ms,
  pageMs: ms,
  voiceMs: ms,
  words: z.array(WordSchema),
});
export const CueSchema = z.object({ schema: z.literal(1), lang: z.string(), durationMs: ms, pages: z.array(PageSchema).min(1) });

export type Word = z.infer<typeof WordSchema>;
export type CuePage = z.infer<typeof PageSchema>;
export type Cue = z.infer<typeof CueSchema>;

export function parseCue(raw: unknown): Cue {
  const parsed = CueSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`The footage sidecar is not the expected shape: ${parsed.error.issues[0]?.message ?? 'invalid'} at ${parsed.error.issues[0]?.path.join('.') ?? ''}.`);
  return parsed.data;
}

export const wordCount = (cue: Cue): number => cue.pages.reduce((n, p) => n + p.words.length, 0);

/** The cut time range a page covers. */
export function pageRange(page: CuePage): { fromMs: number; toMs: number } {
  return { fromMs: page.startMs, toMs: page.startMs + page.pageMs };
}

/** True when `localMs` (relative to the page) does not fall strictly inside a spoken word. */
export function isWordBoundary(page: CuePage, localMs: number): boolean {
  return !page.words.some((w) => w.startMs < localMs && localMs < w.endMs);
}

/** `localMs` if it is already between words, else the nearer edge of the word it falls in (the earlier edge on a tie). */
export function snapToWordEdge(page: CuePage, localMs: number): number {
  const word = page.words.find((w) => w.startMs < localMs && localMs < w.endMs);
  if (!word) return localMs;
  return localMs - word.startMs <= word.endMs - localMs ? word.startMs : word.endMs;
}

export interface MovedEdge {
  scene: string;
  sentence: string;
  field: 'startMs' | 'endMs';
  from: number;
  to: number;
}

/** A scene whose sentence edges all lie between words; the edges that had to move are reported. */
export function alignToWords(scene: Scene, page: CuePage): { scene: Scene; moved: MovedEdge[] } {
  const moved: MovedEdge[] = [];
  const sentences = scene.sentences.map((s) => {
    const next = { ...s };
    for (const field of ['startMs', 'endMs'] as const) {
      const to = snapToWordEdge(page, s[field]);
      if (to !== s[field]) {
        moved.push({ scene: scene.id, sentence: s.id, field, from: s[field], to });
        next[field] = to;
      }
    }
    return next;
  });
  return { scene: moved.length === 0 ? scene : { ...scene, sentences }, moved };
}

export type FootageFilm = { ok: true; spec: FilmSpec; moved: MovedEdge[] } | { ok: false; reason: string };

/**
 * Turn the film of stills into the film of footage. Scene i is page i of the cut: the still moves to the scene's shelf
 * (where `studio_frame_restore` can bring it back, and where the page's offline fallback finds it), a `video` layer
 * takes its place, and the camera keys and transitions that animated the still are cleared, because the published
 * picture already has its camera moves and cuts in it.
 */
export function footageFilm(stills: FilmSpec, cue: Cue, rung: FootageRung = DEFAULT_RUNG): FootageFilm {
  if (stills.scenes.length !== cue.pages.length) {
    return { ok: false, reason: `the film has ${stills.scenes.length} scenes, the cut has ${cue.pages.length} pages` };
  }
  const moved: MovedEdge[] = [];
  const src = cutUrl(rung);
  for (const [i, scene] of stills.scenes.entries()) {
    const page = cue.pages[i]!;
    if (scene.durMs !== page.pageMs) return { ok: false, reason: `scene ${scene.id} is ${scene.durMs} ms, its page in the cut is ${page.pageMs} ms` };
    if (!scene.layers.some((l) => l.kind === 'image' && l.src)) return { ok: false, reason: `scene ${scene.id} has no still to put the footage in place of` };
  }
  const scenes = stills.scenes.map((scene, i): Scene => {
    const page = cue.pages[i]!;
    const aligned = alignToWords(scene, page);
    moved.push(...aligned.moved);
    const still = scene.layers.find((l) => l.id === STILL_LAYER_ID && l.kind === 'image' && l.src) ?? scene.layers.find((l) => l.kind === 'image' && l.src)!;
    const drawsItself = scene.layers.some((l) => l !== still && !l.parked && (l.kind === 'image' || l.kind === 'video' || l.kind === 'procedural'));
    const cut: Scene['layers'][number] = {
      id: CUT_LAYER_ID, kind: 'video', src, startMs: 0, endMs: scene.durMs, z: 0, opacity: 1, fit: 'cover', video: { rate: 1, inMs: page.startMs },
      // The cut's sound is its English narration: a scene with voice takes of its own speaks with them, the cut stays silent.
      ...(hasVoice(scene) ? { audio: { gainDb: 0, muted: true } } : {}),
      ...(drawsItself ? { parked: true } : {}),
    };
    const rest = scene.layers.filter((l) => l !== still);
    return {
      ...aligned.scene,
      // the parked cut goes on top: turned on, it covers the scene's own layers with the published picture of the same moment
      layers: drawsItself ? [...rest, cut] : [cut, ...rest],
      shelf: [...scene.shelf, { id: STILL_LAYER_ID, kind: 'image', src: still.src!, ...(still.fit ? { fit: still.fit } : {}) }],
      ...(drawsItself ? {} : { camera: { keys: [] }, transitionIn: { kind: 'cut' as const, ms: 0 } }),
    };
  });
  return { ok: true, spec: { ...stills, scenes }, moved };
}

/** Whether a scene has a voice take of its own, of the whole scene or of a sentence, in any language. */
function hasVoice(scene: Scene): boolean {
  const any = (voice: Record<string, { takes: unknown[] }> | undefined): boolean => Object.values(voice ?? {}).some((v) => v.takes.length > 0);
  return any(scene.voice) || scene.sentences.some((s) => any(s.voice));
}

/** The footage layer of a scene: the cut's layer when it plays, else the topmost `video` layer with a source that is not parked nor a window. */
export function footageLayer(scene: Scene): Scene['layers'][number] | undefined {
  const cut = scene.layers.find((l) => l.id === CUT_LAYER_ID && l.kind === 'video' && l.src);
  if (cut && !cut.parked) return cut;
  return [...scene.layers].reverse().find((l) => l.kind === 'video' && l.src && !l.parked && !isWindow(l));
}

export interface Segment {
  scene: string;
  /** Film time the scene starts, ms. */
  filmMs: number;
  src: string;
  /** The range of the source file the scene plays, ms. */
  fromMs: number;
  toMs: number;
}

/** What the film plays, in order, as ranges of the source: the re-cut as a list. Scenes without footage are skipped. */
export function segmentsOf(spec: FilmSpec): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const scene of spec.scenes) {
    if (scene.parked) continue;
    const layer = footageLayer(scene);
    if (layer?.src) {
      const video = layer.video ?? { rate: 1 };
      out.push({ scene: scene.id, filmMs: at + layer.startMs, src: layer.src, fromMs: Math.round(videoSourceMs(video, 0)), toMs: Math.round(videoSourceMs(video, layer.endMs - layer.startMs)) });
    }
    at += scene.durMs + scene.pauseMs;
  }
  return out;
}

export interface AudioCue {
  src: string;
  /** Where in the source file the sound should be, ms. */
  sourceMs: number;
  /** Playback rate of the source at this moment. */
  rate: number;
}

/**
 * The sound at film time `tMs`: the footage layer showing then, at the source time it shows. null when nothing is heard:
 * no footage on screen, the held frame of a pause, or a time outside the film. This is the preview's audio clock; the
 * export does not read it.
 */
export function audioAt(spec: FilmSpec, tMs: number): AudioCue | null {
  const at = resolveTime(spec, tMs);
  if (!at || at.inPause) return null;
  const scene = spec.scenes.find((s) => s.id === at.sceneId);
  if (!scene) return null;
  const layer = [...scene.layers].reverse().find((l) => l.kind === 'video' && l.src && !l.parked && !isWindow(l) && at.localMs >= l.startMs && at.localMs < l.endMs);
  if (!layer?.src) return null;
  const video = layer.video ?? { rate: 1 };
  const local = at.localMs - layer.startMs;
  return { src: layer.src, sourceMs: videoSourceMs(video, local), rate: rateAt(video, local) };
}

function rateAt(video: NonNullable<Scene['layers'][number]['video']>, localMs: number): number {
  if (!video.segments || video.segments.length === 0) return video.rate;
  let left = localMs;
  for (const seg of video.segments) {
    const len = (seg.toMs - seg.fromMs) / seg.rate;
    if (left < len) return seg.rate;
    left -= len;
  }
  return video.segments[video.segments.length - 1]!.rate;
}

/**
 * The film as the page draws it when the footage cannot be opened (offline, blocked): every footage layer in `missing`
 * is swapped for the scene's shelved still, so the preview shows the same film as stills instead of hatched placeholders.
 * A scene with no shelved still keeps its layer, and so does a window (it draws nothing without its picture; the still over
 * the whole frame would hide the scene).
 */
export function withStills(spec: FilmSpec, missing: ReadonlySet<string>): FilmSpec {
  if (missing.size === 0) return spec;
  const swapped = (l: Scene['layers'][number]): boolean => l.kind === 'video' && l.src !== undefined && missing.has(l.src) && !isWindow(l);
  return {
    ...spec,
    scenes: spec.scenes.map((scene) => {
      const still = scene.shelf.find((r) => r.kind === 'image');
      if (!still || !scene.layers.some(swapped)) return scene;
      return {
        ...scene,
        layers: scene.layers.map((l) =>
          swapped(l)
            ? { id: l.id, kind: 'image' as const, src: still.src, startMs: l.startMs, endMs: l.endMs, z: l.z, opacity: l.opacity, fit: still.fit ?? 'cover', ...(l.parked ? { parked: true } : {}) }
            : l,
        ),
      };
    }),
  };
}
