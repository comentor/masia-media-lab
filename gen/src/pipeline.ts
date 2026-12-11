import { evidenceSheet, frameAt, type SheetCell } from './anchors.ts';
import { framesOfClip, type FrameOptions } from './frames.ts';
import { sha256, type Json } from './hash.ts';
import { decodePng, encodePng } from './png.ts';
import type { Runner, Stage } from './runner.ts';
import { ALIGNED_MIN, scoreShape, verdictOf, type ShapeScore, type ShapeVerdict } from './shape.ts';
import type { Artifact } from './types.ts';

/**
 * The film's generation recipe as stages: anchors -> one stage per take -> score.
 *
 * Anchors are pictures whose shapes the clip must keep. The first and last go to the model as start and end images; every
 * anchor (middle ones too) is what the clip is scored against at the same relative time. A take is one model run. The
 * score stage reads every take's clip, scores shape retention per anchor, draws an evidence sheet, and names the best take.
 */
export interface AnchorSpec {
  name: string;
  /** Relative time in the clip, 0..1. The first anchor should be 0, the last 1. */
  at: number;
  png: Uint8Array;
}

export interface TakeSpec {
  id: string;
  /** Provider name registered with the runner. */
  provider: string;
  model: string;
  prompt?: string;
  /** Model input except files and prompt. `duration` defaults to `seconds`. */
  params?: Record<string, Json>;
  seed?: number | null;
  /** Length of the clip the take asks for. */
  seconds: number;
  estimateUsd?: number;
}

export interface AnchoredClipOptions {
  anchors: AnchorSpec[];
  takes: TakeSpec[];
  /** Verdict threshold for "passing". Default 70 (the film's "aligned" band). */
  minScore?: number;
  /** Width the frames are scored at. Default 320. */
  scoreWidth?: number;
  frames?: FrameOptions;
}

export interface AnchorScore {
  anchor: string;
  at: number;
  score: ShapeScore;
}

export interface TakeScore {
  take: string;
  frames: number;
  anchors: AnchorScore[];
  /** Worst anchor: a take is as good as its worst keyframe. */
  min: number;
  mean: number;
  verdict: ShapeVerdict;
}

export interface AnchoredReport {
  minScore: number;
  takes: TakeScore[];
  /** Takes with `min >= minScore`, best first. */
  passing: string[];
  /** Highest `min`, then highest `mean`; null when there are no takes. */
  best: string | null;
}

export const ANCHOR_STAGE = 'anchors';
export const SCORE_STAGE = 'score';
export const takeStageId = (id: string) => `take-${id}`;

export function anchoredClipStages(o: AnchoredClipOptions): Stage[] {
  if (o.anchors.length < 2) throw new Error('anchoredClipStages: need at least a start and an end anchor');
  const anchors = [...o.anchors].sort((a, b) => a.at - b.at);
  const minScore = o.minScore ?? ALIGNED_MIN;
  const names = new Set<string>();
  for (const a of anchors) {
    if (names.has(a.name)) throw new Error(`duplicate anchor name "${a.name}"`);
    names.add(a.name);
  }
  const first = anchors[0]!.name, last = anchors[anchors.length - 1]!.name;

  const anchorStage: Stage = {
    id: ANCHOR_STAGE,
    // the picture bytes are part of the stage key: swap an anchor and every take after it runs again
    params: anchors.map((a) => ({ name: a.name, at: a.at, sha256: sha256(a.png) })),
    async run(ctx) {
      const out: Record<string, Artifact> = {};
      for (const a of anchors) out[a.name] = await ctx.put(`${a.name}.png`, a.png);
      return out;
    },
  };

  const takeStages: Stage[] = o.takes.map((take) => ({
    id: takeStageId(take.id),
    needs: [ANCHOR_STAGE],
    params: { ...take, params: take.params ?? {}, seed: take.seed ?? null } as unknown as Json,
    async run(ctx) {
      const a = ctx.inputs[ANCHOR_STAGE] as Record<string, Artifact>;
      const outs = await ctx.generate({
        id: take.id,
        provider: take.provider,
        kind: 'video',
        model: take.model,
        ...(take.prompt !== undefined ? { prompt: take.prompt } : {}),
        params: { duration: take.seconds, ...(take.params ?? {}) },
        inputs: { start_image: a[first] as Artifact, end_image: a[last] as Artifact },
        seed: take.seed ?? null,
        outputSeconds: take.seconds,
        ...(take.estimateUsd !== undefined ? { estimateUsd: take.estimateUsd } : {}),
      });
      const clip = outs[0];
      if (!clip) throw new Error(`${take.id}: the provider returned no output`);
      return { clip };
    },
  }));

  const scoreStage: Stage = {
    id: SCORE_STAGE,
    needs: [ANCHOR_STAGE, ...o.takes.map((t) => takeStageId(t.id))],
    params: { minScore, scoreWidth: o.scoreWidth ?? 320 },
    async run(ctx) {
      const refs = await Promise.all(anchors.map(async (a) => ({ spec: a, img: decodePng(await ctx.read((ctx.inputs[ANCHOR_STAGE] as Record<string, Artifact>)[a.name] as Artifact)) })));
      const takes: TakeScore[] = [];
      const outputs: Record<string, Artifact> = {};
      for (const take of o.takes) {
        const clip = (ctx.inputs[takeStageId(take.id)] as Record<string, Artifact>)['clip'] as Artifact;
        const frames = await framesOfClip(await ctx.read(clip), { width: o.scoreWidth ?? 320, ...(o.frames ?? {}) });
        const scored: AnchorScore[] = [];
        const cells: SheetCell[] = [];
        for (const r of refs) {
          const generated = frameAt(frames, r.spec.at);
          const score = scoreShape(r.img, generated, { width: o.scoreWidth ?? 320 });
          scored.push({ anchor: r.spec.name, at: r.spec.at, score });
          cells.push({ reference: r.img, generated, score });
        }
        const min = Math.min(...scored.map((s) => s.score.score));
        const mean = Math.round((scored.reduce((s, x) => s + x.score.score, 0) / scored.length) * 10) / 10;
        takes.push({ take: take.id, frames: frames.length, anchors: scored, min, mean, verdict: verdictOf(min) });
        outputs[`sheet-${take.id}`] = await ctx.put(`sheet-${take.id}.png`, encodePng(evidenceSheet(cells)));
      }
      const ranked = [...takes].sort((a, b) => b.min - a.min || b.mean - a.mean);
      const report: AnchoredReport = {
        minScore,
        takes,
        passing: ranked.filter((t) => t.min >= minScore).map((t) => t.take),
        best: ranked[0]?.take ?? null,
      };
      outputs['report'] = await ctx.put('report.json', new TextEncoder().encode(`${JSON.stringify(report, null, 2)}\n`));
      ctx.note('best', report.best);
      ctx.note('passing', report.passing);
      return outputs;
    },
  };

  return [anchorStage, ...takeStages, scoreStage];
}

/** Read the report a finished run left behind. */
export async function readReport(runner: Runner): Promise<AnchoredReport> {
  const art = runner.outputsOf(SCORE_STAGE)['report'];
  if (!art) throw new Error('no report: the score stage has not finished');
  return JSON.parse(new TextDecoder().decode(await runner.cache.get(art.sha256))) as AnchoredReport;
}
