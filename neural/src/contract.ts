/**
 * The neural pass as a scene carries it, and the artifacts it points at: what a model was given (a control pack), what it made (runs, each
 * with its video and the numbers of the checks), and which run the scene shows (`pick`).
 *
 * зводить Д6: these types belong to the film's schema (`Scene.artifacts`, `Scene.neural` in `spec/src/schema.ts`). They live here until the
 * schema has them, so that this chapter and the studio tools can be written against them first; once it has them, this file re-exports
 * them from the spec package and `neuralProblems` becomes part of its validation.
 */

export const ARTIFACT_KINDS = ['model', 'texture', 'sprite-pack', 'image', 'video', 'audio', 'data', 'engine'] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];
export const isArtifactKind = (v: unknown): v is ArtifactKind => typeof v === 'string' && (ARTIFACT_KINDS as readonly string[]).includes(v);

/**
 * A file or a folder a scene owns: a control pack (`data`), a model's video (`video`), a texture. `src` says where it is: a path in the
 * repository or an https URL. `sha256` and `bytes` are the file's; for a control pack, `sha256` is the manifest's `contentHash`.
 */
export interface Artifact {
  readonly id: string;
  readonly kind: ArtifactKind;
  readonly title: string;
  readonly src: string;
  readonly sha256?: string;
  readonly bytes?: number;
  readonly note?: string;
}

/**
 * The shape gate's numbers for one run (gates/README.md). `bar` is the plain bar; with `ownMargin` set, each frame was judged at the lower
 * of the bar and the pack's own reading of that frame less the margin, `failedFramesRelative` counts the frames under that, and `status`
 * follows it. `reads`: what the pack gave the gate, its depth and its masks, or the masks alone (an engine that draws in 2D has no depth:
 * the edges are then the outlines of the masks and nothing else).
 */
export interface ShapeNumbers {
  readonly status: 'PASS' | 'FAIL';
  readonly frames: number;
  readonly bar: number;
  readonly ownMargin: number | null;
  readonly failedFrames: number;
  readonly failedFramesRelative: number | null;
  readonly worstCorrelation: number;
  readonly worstFrame: number;
  readonly medianCorrelation: number;
  readonly reads: 'depth+masks' | 'masks';
}

/** The sky diagnostic, never judged: of the pixels the pack's masks call sky, the share lit in the output (gates/README.md). */
export interface SkyNumbers {
  readonly framesRead: number;
  readonly medianShare: number | null;
  readonly worstShare: number | null;
  readonly worstFrame: number | null;
  readonly framesOver: number;
}

/** The flicker gate over the frames' mean luma (gates/README.md): windows read, windows with a tone, one-frame pops. */
export interface FlickerNumbers {
  readonly status: 'PASS' | 'FAIL' | 'SKIP';
  readonly windows: number;
  readonly flickeringWindows: number;
  readonly strongestLevels: number;
  readonly pops: number;
}

/** One run of a model over the pass's control pack: the model, the seed, the video it made, and what the checks read on it. */
export interface NeuralRun {
  readonly id: string;
  readonly model: string;
  readonly seed: number;
  readonly video: string;
  readonly gates: { readonly shape: ShapeNumbers; readonly sky?: SkyNumbers; readonly flicker?: FlickerNumbers };
}

/**
 * A neural pass of a scene: which adapter ran the model (`neural/src/adapter.ts`), the control pack it was given (the id of one of the
 * scene's artifacts), the runs, and the run the scene shows (`pick`, the id of one of them; none until one is picked).
 */
export interface NeuralPass {
  readonly id: string;
  readonly adapter: string;
  readonly controlPack: string;
  readonly runs: readonly NeuralRun[];
  readonly pick?: string;
}

/** A scene as far as the pass reads it. */
export interface SceneWithNeural {
  readonly id: string;
  readonly artifacts?: readonly Artifact[];
  readonly neural?: readonly NeuralPass[];
}

const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isUnit = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= -1 && v <= 1;

/** What is wrong with the numbers of one run, as sentences (none: nothing). */
export function runProblems(run: NeuralRun, where = `run ${run.id}`): string[] {
  const out: string[] = [];
  if (!ID.test(run.id)) out.push(`${where}: the id "${run.id}" is not a short lower-case id`);
  if (typeof run.model !== 'string' || run.model === '') out.push(`${where}: no model`);
  if (!Number.isInteger(run.seed) || run.seed < 0) out.push(`${where}: the seed is a whole number, 0 or more`);
  if (typeof run.video !== 'string' || run.video === '') out.push(`${where}: no video`);
  const s = run.gates?.shape;
  if (!s) return [...out, `${where}: no shape reading`];
  if (s.status !== 'PASS' && s.status !== 'FAIL') out.push(`${where}: the shape status is PASS or FAIL`);
  if (!isCount(s.frames) || s.frames === 0) out.push(`${where}: the shape gate read no frames`);
  if (!isCount(s.failedFrames) || s.failedFrames > s.frames) out.push(`${where}: failedFrames is a count of the frames read`);
  if (s.failedFramesRelative !== null && (!isCount(s.failedFramesRelative) || s.failedFramesRelative > s.frames)) out.push(`${where}: failedFramesRelative is a count of the frames read, or null`);
  if ((s.ownMargin === null) !== (s.failedFramesRelative === null)) out.push(`${where}: ownMargin and failedFramesRelative are both set or both null`);
  if (!isUnit(s.bar) || !isUnit(s.worstCorrelation) || !isUnit(s.medianCorrelation)) out.push(`${where}: the bar and the correlations are numbers from -1 to 1`);
  const failing = s.failedFramesRelative ?? s.failedFrames;
  if ((s.status === 'PASS') !== (failing === 0)) out.push(`${where}: the shape status says ${s.status} but ${failing} frames are under their bar`);
  if (s.reads !== 'depth+masks' && s.reads !== 'masks') out.push(`${where}: the shape gate reads depth+masks or masks`);
  return out;
}

/**
 * What is wrong with a scene's artifacts and passes, as sentences (none: nothing): ids unique, a kind from the list, a pass's control pack
 * one of the scene's artifacts, a pick one of the pass's runs.
 */
export function neuralProblems(scene: SceneWithNeural): string[] {
  const out: string[] = [];
  const artifacts = scene.artifacts ?? [];
  const seen = new Set<string>();
  for (const a of artifacts) {
    if (!ID.test(a.id)) out.push(`scene ${scene.id}: artifact id "${a.id}" is not a short lower-case id`);
    if (seen.has(a.id)) out.push(`scene ${scene.id}: two artifacts are called "${a.id}"`);
    seen.add(a.id);
    if (!isArtifactKind(a.kind)) out.push(`scene ${scene.id}: artifact ${a.id} has the kind "${String(a.kind)}", not one of ${ARTIFACT_KINDS.join(', ')}`);
    if (typeof a.src !== 'string' || a.src === '') out.push(`scene ${scene.id}: artifact ${a.id} has no src`);
    if (a.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(a.sha256)) out.push(`scene ${scene.id}: artifact ${a.id}: sha256 is 64 hex digits`);
    if (a.bytes !== undefined && !isCount(a.bytes)) out.push(`scene ${scene.id}: artifact ${a.id}: bytes is a count`);
  }
  const passes = new Set<string>();
  for (const p of scene.neural ?? []) {
    const where = `scene ${scene.id}, pass ${p.id}`;
    if (!ID.test(p.id)) out.push(`${where}: the id is not a short lower-case id`);
    if (passes.has(p.id)) out.push(`scene ${scene.id}: two passes are called "${p.id}"`);
    passes.add(p.id);
    if (!seen.has(p.controlPack)) out.push(`${where}: the control pack "${p.controlPack}" is not an artifact of the scene`);
    const runs = new Set<string>();
    for (const r of p.runs) {
      if (runs.has(r.id)) out.push(`${where}: two runs are called "${r.id}"`);
      runs.add(r.id);
      out.push(...runProblems(r, `${where}, run ${r.id}`));
    }
    if (p.pick !== undefined && !runs.has(p.pick)) out.push(`${where}: the pick "${p.pick}" is not one of its runs`);
  }
  return out;
}

/** One row of the iteration table: a run of a pass, its numbers, and whether the scene shows it. */
export interface IterationRow {
  readonly pass: string;
  readonly run: string;
  readonly model: string;
  readonly seed: number;
  readonly shape: ShapeNumbers['status'];
  readonly reads: ShapeNumbers['reads'];
  readonly failedFrames: number;
  readonly failedFramesRelative: number | null;
  readonly frames: number;
  readonly worstCorrelation: number;
  readonly medianCorrelation: number;
  readonly skyFramesOver: number | null;
  readonly flicker: FlickerNumbers['status'] | null;
  readonly picked: boolean;
}

const f3 = (v: number): string => v.toFixed(3);

/**
 * Every run of every pass of a scene, in the order they were added, as rows and as a Markdown table (the table the live runs of the README
 * are, made from the scene instead of by hand). A dash where a check was not read.
 */
export function iterationTable(scene: SceneWithNeural): { readonly rows: readonly IterationRow[]; readonly markdown: string } {
  const rows: IterationRow[] = (scene.neural ?? []).flatMap((p) =>
    p.runs.map((r) => ({
      pass: p.id,
      run: r.id,
      model: r.model,
      seed: r.seed,
      shape: r.gates.shape.status,
      reads: r.gates.shape.reads,
      failedFrames: r.gates.shape.failedFrames,
      failedFramesRelative: r.gates.shape.failedFramesRelative,
      frames: r.gates.shape.frames,
      worstCorrelation: r.gates.shape.worstCorrelation,
      medianCorrelation: r.gates.shape.medianCorrelation,
      skyFramesOver: r.gates.sky?.framesOver ?? null,
      flicker: r.gates.flicker?.status ?? null,
      picked: p.pick === r.id,
    })),
  );
  const head = '| Pass | Run | Model | Seed | Shape | Reads | Under the bar | Under the rule | Worst | Median | Sky frames lit | Flicker | Shown |';
  const line = '|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const body = rows.map(
    (r) =>
      `| ${r.pass} | ${r.run} | ${r.model} | ${r.seed} | ${r.shape} | ${r.reads} | ${r.failedFrames} of ${r.frames} | ${r.failedFramesRelative ?? '-'} | ${f3(r.worstCorrelation)} | ${f3(r.medianCorrelation)} | ${r.skyFramesOver ?? '-'} | ${r.flicker ?? '-'} | ${r.picked ? 'yes' : ''} |`,
  );
  return { rows, markdown: [head, line, ...body].join('\n') };
}
