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
/** The rung the editor streams: 960x540 is what the preview draws (it is at most 960 px wide). */
export const FOOTAGE_RUNGS = ['540p', '720p', '1080p'] as const;
export type FootageRung = (typeof FOOTAGE_RUNGS)[number];
export const DEFAULT_RUNG: FootageRung = '540p';

export const cutUrl = (rung: FootageRung = DEFAULT_RUNG): string => `${FOOTAGE_BASE}${CUT_NAME}.${rung}.mp4`;
export const CUE_URL = `${FOOTAGE_BASE}${CUT_NAME}.json`;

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

/** The footage layer of a scene: the cut's layer when it plays, else the topmost `video` layer with a source that is not parked. */
export function footageLayer(scene: Scene): Scene['layers'][number] | undefined {
  const cut = scene.layers.find((l) => l.id === CUT_LAYER_ID && l.kind === 'video' && l.src);
  if (cut && !cut.parked) return cut;
  return [...scene.layers].reverse().find((l) => l.kind === 'video' && l.src && !l.parked);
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
  const layer = [...scene.layers].reverse().find((l) => l.kind === 'video' && l.src && !l.parked && at.localMs >= l.startMs && at.localMs < l.endMs);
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
 * A scene with no shelved still keeps its layer.
 */
export function withStills(spec: FilmSpec, missing: ReadonlySet<string>): FilmSpec {
  if (missing.size === 0) return spec;
  return {
    ...spec,
    scenes: spec.scenes.map((scene) => {
      const still = scene.shelf.find((r) => r.kind === 'image');
      if (!still || !scene.layers.some((l) => l.kind === 'video' && l.src && missing.has(l.src))) return scene;
      return {
        ...scene,
        layers: scene.layers.map((l) =>
          l.kind === 'video' && l.src && missing.has(l.src)
            ? { id: l.id, kind: 'image' as const, src: still.src, startMs: l.startMs, endMs: l.endMs, z: l.z, opacity: l.opacity, fit: still.fit ?? 'cover', ...(l.parked ? { parked: true } : {}) }
            : l,
        ),
      };
    }),
  };
}
