/**
 * sceneSplit: cut one scene in two at the silence before a chosen sentence.
 *
 * The cut is not "wherever you point"; it is placed so that nothing audible or visible is clipped:
 *  - It lies in the pause between the previous narration and the chosen sentence: the midpoint of that gap,
 *    but never closer than 40 ms to the end of the previous sentence, and never later than the chosen
 *    sentence's start. Overlapping sentences (cue-overlap) have no clean gap and are refused.
 *  - Every layer that spans the cut is split with it, and the second half resumes exactly where the first
 *    stopped: a video continues at the source millisecond it reached, a generator gets a timeOffsetMs so
 *    traffic keeps moving instead of restarting, the camera holds its state at the cut, a masia span is cut.
 *  - The pause after the scene moves to the second half, so the film is exactly as long as before.
 *  - Sentences that restart their numbering with the scene ("s02.3" -> "s05.1") are re-keyed.
 */
import { z } from 'zod';
import { SPLIT_MIN_AFTER_SENTENCE_MS, SceneSchema, type FilmSpec, type Layer, type Scene } from '../schema.ts';
import { splitCamera, type CameraState } from '../camera.ts';
import { totalDurationMs } from '../timeline.ts';
import { splitVideoAt } from '../video.ts';
import { checkPlanHash, makePlan, runtimeImpact, type Computed, type PlanResult } from './plan.ts';
import { checkDraft, clone, commit, parseArgs, refuse, type OpResult, type Refusal, type WriteOpts } from './result.ts';
import { findScene, isRefusal, nextSceneId, rewriteAddress } from './util.ts';

export const SceneSplitArgs = z.object({
  id: z.string().min(1),
  /** Sentence id: the new scene starts with this sentence. It cannot be the first sentence (nothing to split off). */
  beforeSentence: z.string().min(1),
  /** Id of the new (second) scene; default is the next free sNN. */
  newId: SceneSchema.shape.id.optional(),
  /** Title of the second half; default is "<title> (2)". */
  title: z.string().optional(),
});
export const SceneSplitApplyArgs = SceneSplitArgs.extend({ planHash: z.string().optional() });

export interface SplitPlan {
  sceneId: string;
  newSceneId: string;
  beforeSentence: string;
  cutMs: number;
  /** The silence the cut falls in, and which rule picked the spot. */
  gap: { fromMs: number; toMs: number; widthMs: number; rule: 'midpoint' | 'min-after-sentence' | 'at-next-sentence' };
  head: { durMs: number; sentences: string[] };
  tail: { durMs: number; pauseMs: number; sentences: string[] };
  /** Sentences whose id changes because they were numbered with the scene. */
  rekeyed: Array<{ from: string; to: string }>;
  layers: Array<{ id: string; tailId: string | null; where: 'head' | 'tail' | 'both' }>;
  /** What keeps the seam invisible. */
  seam: {
    camera: CameraState | null;
    videos: Array<{ layerId: string; tailInMs: number | null }>;
    generators: Array<{ layerId: string; timeOffsetMs: number }>;
    masia: 'none' | 'head' | 'tail' | 'both';
  };
  runtime: { beforeMs: number; afterMs: number; deltaMs: number };
}

type SplitArgs = z.output<typeof SceneSplitArgs>;

const isNum = (v: unknown): v is number => typeof v === 'number';

export function computeSplit(spec: FilmSpec, a: SplitArgs): Computed<SplitPlan> | Refusal {
  const scene = findScene(spec, a.id);
  if (isRefusal(scene)) return scene;
  if (scene.parked) {
    return refuse('SPLIT_SCENE_PARKED', `Scene ${scene.id} is parked. Unpark it first: a parked scene has no place on the timeline for the seam to sit in.`, { id: scene.id });
  }
  const at = scene.sentences.findIndex((s) => s.id === a.beforeSentence);
  if (at < 0) {
    return refuse('SENTENCE_UNKNOWN', `Scene ${scene.id} has no sentence "${a.beforeSentence}". Sentences: ${scene.sentences.map((s) => s.id).join(', ') || '(none)'}.`, { sceneId: scene.id, sentenceId: a.beforeSentence });
  }
  if (at === 0) {
    return refuse('SPLIT_BEFORE_OUT_OF_RANGE', `Sentence ${a.beforeSentence} is the first of scene ${scene.id}: there is nothing before it to split off. Pick the second sentence or later.`, { sceneId: scene.id, sentenceId: a.beforeSentence });
  }
  const newId = a.newId ?? nextSceneId(spec);
  if (spec.scenes.some((s) => s.id === newId)) return refuse('SPLIT_NEW_ID_TAKEN', `Scene id "${newId}" is already used; pick another newId.`, { newId });

  const headSentences = scene.sentences.slice(0, at);
  const tailSentences = scene.sentences.slice(at);
  const headEnd = Math.max(...headSentences.map((s) => s.endMs));
  const tailStart = Math.min(...tailSentences.map((s) => s.startMs));
  if (headEnd > tailStart) {
    return refuse('SPLIT_SENTENCE_STRADDLES_CUT', `Narration before and after sentence ${a.beforeSentence} overlaps (${headEnd} > ${tailStart} ms): there is no silence to cut in. Fix the cues first.`, { headEnd, tailStart });
  }
  const mid = Math.round((headEnd + tailStart) / 2);
  const wanted = Math.max(mid, headEnd + SPLIT_MIN_AFTER_SENTENCE_MS);
  const cut = Math.min(wanted, tailStart);
  const rule = wanted > tailStart ? 'at-next-sentence' : wanted > mid ? 'min-after-sentence' : 'midpoint';
  const tr = scene.transitionIn;
  if (cut < 1 || cut >= scene.durMs || (tr.kind !== 'cut' && cut < tr.ms)) {
    return refuse('SPLIT_BEFORE_OUT_OF_RANGE', `The cut would fall at ${cut} ms, inside the scene's own ${tr.ms} ms ${tr.kind} (or outside the scene). Shorten the transition first.`, { cutMs: cut, transitionMs: tr.ms });
  }

  const next = clone(spec);
  const idx = next.scenes.findIndex((s) => s.id === scene.id);
  const orig = next.scenes[idx]!;

  // sentences: head keeps its ids; index-numbered tail sentences ("s02.5") restart as "<newId>.1", "<newId>.2", ...
  const indexed = new RegExp(`^${scene.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.\\d+$`);
  const rekeyAll = tailSentences.every((s) => indexed.test(s.id));
  const rekeyed: SplitPlan['rekeyed'] = [];
  const tailOut = tailSentences.map((s, i) => {
    const to = rekeyAll ? `${newId}.${i + 1}` : s.id;
    if (to !== s.id) rekeyed.push({ from: s.id, to });
    return { ...clone(s), id: to, startMs: s.startMs - cut, endMs: s.endMs - cut };
  });

  // layers
  const headLayers: Layer[] = [];
  const tailLayers: Layer[] = [];
  const layerPlan: SplitPlan['layers'] = [];
  const videos: SplitPlan['seam']['videos'] = [];
  const generators: SplitPlan['seam']['generators'] = [];
  for (const l of orig.layers) {
    const tailId = rewriteAddress(l.id, scene.id, newId);
    if (l.endMs <= cut) {
      headLayers.push(l);
      layerPlan.push({ id: l.id, tailId: null, where: 'head' });
    } else if (l.startMs >= cut) {
      tailLayers.push({ ...l, id: tailId, startMs: l.startMs - cut, endMs: l.endMs - cut });
      layerPlan.push({ id: l.id, tailId, where: 'tail' });
    } else {
      const head: Layer = { ...clone(l), endMs: cut };
      const tail: Layer = { ...clone(l), id: tailId, startMs: 0, endMs: l.endMs - cut };
      const into = cut - l.startMs;
      if (l.kind === 'video') {
        const v = l.video ?? { rate: 1 };
        const parts = splitVideoAt(v, into);
        if (l.video) head.video = parts.head;
        tail.video = parts.tail;
        videos.push({ layerId: l.id, tailInMs: parts.tail.segments ? null : (parts.tail.inMs ?? 0) });
      }
      if (l.kind === 'procedural') {
        const prior = l.params?.timeOffsetMs;
        const offset = (isNum(prior) ? prior : 0) + into;
        tail.params = { ...(l.params ?? {}), timeOffsetMs: offset };
        generators.push({ layerId: l.id, timeOffsetMs: offset });
      }
      headLayers.push(head);
      tailLayers.push(tail);
      layerPlan.push({ id: l.id, tailId, where: 'both' });
    }
  }

  // camera and masia
  const cam = splitCamera(orig.camera, cut);
  let headMasia: Scene['masia'];
  let tailMasia: Scene['masia'];
  let masiaPlan: SplitPlan['seam']['masia'] = 'none';
  const m = orig.masia;
  if (m) {
    if (m.endMs <= cut) { headMasia = m; masiaPlan = 'head'; }
    else if (m.startMs >= cut) { tailMasia = { ...m, startMs: m.startMs - cut, endMs: m.endMs - cut }; masiaPlan = 'tail'; }
    else { headMasia = { ...m, endMs: cut }; tailMasia = { ...m, startMs: 0, endMs: m.endMs - cut }; masiaPlan = 'both'; }
  }

  // sound effects: each goes with the half it starts in; an anchor follows its layer's id into the tail
  const headSfx = (orig.sfx ?? []).filter((fx) => fx.startMs < cut);
  const tailSfx = (orig.sfx ?? [])
    .filter((fx) => fx.startMs >= cut)
    .map((fx) => ({ ...clone(fx), id: rewriteAddress(fx.id, scene.id, newId), startMs: fx.startMs - cut, ...(fx.anchor ? { anchor: { ...fx.anchor, layerId: rewriteAddress(fx.anchor.layerId, scene.id, newId) } } : {}) }));

  const head: Scene = {
    ...orig,
    durMs: cut,
    pauseMs: 0,
    sentences: orig.sentences.slice(0, at),
    layers: headLayers,
    camera: cam.head,
    ...(headMasia ? { masia: headMasia } : {}),
  };
  if (!headMasia) delete head.masia;
  if (orig.sfx) {
    if (headSfx.length > 0) head.sfx = headSfx;
    else delete head.sfx;
  }
  const tail: Scene = {
    id: newId,
    title: a.title ?? `${scene.title} (2)`,
    durMs: scene.durMs - cut,
    pauseMs: scene.pauseMs,
    parked: false,
    sentences: tailOut,
    layers: tailLayers,
    camera: cam.tail,
    transitionIn: { kind: 'cut', ms: 0 },
    ...(tailMasia ? { masia: tailMasia } : {}),
    shelf: [],
    // the layers cut in two name the same artifacts on both sides of the cut; the neural passes stay with the first half
    ...(orig.artifacts ? { artifacts: clone(orig.artifacts) } : {}),
    ...(tailSfx.length > 0 ? { sfx: tailSfx } : {}),
  };
  next.scenes.splice(idx, 1, head, tail);

  const plan: SplitPlan = {
    sceneId: scene.id,
    newSceneId: newId,
    beforeSentence: a.beforeSentence,
    cutMs: cut,
    gap: { fromMs: headEnd, toMs: tailStart, widthMs: tailStart - headEnd, rule },
    head: { durMs: head.durMs, sentences: head.sentences.map((s) => s.id) },
    tail: { durMs: tail.durMs, pauseMs: tail.pauseMs, sentences: tail.sentences.map((s) => s.id) },
    rekeyed,
    layers: layerPlan,
    seam: { camera: cam.stateAtCut, videos, generators, masia: masiaPlan },
    runtime: runtimeImpact(totalDurationMs(spec), totalDurationMs(next)),
  };
  return {
    plan,
    next,
    changes: [
      { kind: 'scene.split', sceneId: scene.id, field: 'durMs', from: scene.durMs, to: head.durMs, note: `cut at ${cut} ms (${rule}); new scene ${newId} takes ${tail.sentences.length} sentence(s)` },
      { kind: 'scene.add', sceneId: newId, to: { durMs: tail.durMs, pauseMs: tail.pauseMs }, note: `second half of ${scene.id}` },
    ],
  };
}

/** Dry run: what splitting would do, plus the planHash to apply it. Writes nothing. */
export function planSceneSplit(spec: FilmSpec, args: z.input<typeof SceneSplitArgs>): PlanResult<SplitPlan> {
  const a = parseArgs(SceneSplitArgs, args);
  if (!a.ok) return a;
  const c = computeSplit(spec, a.value);
  if ('ok' in c) return c;
  return makePlan('sceneSplit', a.value, spec, c);
}

/** Apply a reviewed plan. Refuses PLAN_REQUIRED without a planHash and PLAN_STALE when the film moved on. */
export function sceneSplit(spec: FilmSpec, args: z.input<typeof SceneSplitApplyArgs>, opts: WriteOpts): OpResult {
  const stale = checkDraft(spec, opts);
  if (stale) return stale;
  const a = parseArgs(SceneSplitApplyArgs, args);
  if (!a.ok) return a;
  const { planHash, ...rest } = a.value;
  const c = computeSplit(spec, rest);
  if ('ok' in c) return c;
  const gate = checkPlanHash('sceneSplit', rest, spec, c, planHash);
  if (gate) return gate;
  return commit(spec, c.next, c.changes);
}
