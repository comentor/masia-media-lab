/**
 * The keyframes lane under the camera: the scene's keyframes (`Scene.keyframes`, neural/KEYFRAMES.md) where they stand in time, each
 * with its approved picture (locked to its sha256) or its pile of candidates, and the segments between neighbours with their state as
 * the tools say it (`segmentState`, the same code). Read only: keyframes are planned, proposed and run by the `keyframes` command and
 * recorded by the studio_keyframe_* tools.
 */
import type { Scene, Segment } from '@masia-media-lab/spec';
import { segmentState, type SegmentStateName } from '@masia-media-lab/studio-tools/keyframe-state';
import { Icon } from './icons';
import { mediaUrl, secText, shortHash } from './model';

export interface Lane {
  key: string;
  head: React.ReactNode;
  body: React.ReactNode;
  tall?: boolean;
}

/** How each state is drawn: the class of its bar. */
const LOOK: Record<SegmentStateName, string> = { current: 'fresh', stale: 'stale', waiting: 'waiting', ready: 'ready', unpicked: 'ready', failed: 'fail' };

const PLAN_HINT = 'pnpm --filter @masia-media-lab/neural keyframes -- plan <pack> --at 0,2000,4000 --dir <board>, then record them with studio_keyframe_add';

/** The bar's words and its tooltip for a segment in its state. */
function segmentText(g: Segment, state: SegmentStateName, reasons: readonly string[]): { text: string; tip: string } {
  const ends = `${g.from} → ${g.to}`;
  if (state === 'current') {
    const run = g.runs.find((r) => r.id === g.pick)!;
    const seam = Math.max(run.gates.seam.first.meanAbs, run.gates.seam.last.meanAbs);
    return { text: `seam ${seam.toFixed(1)}`, tip: `${ends}: run ${run.id} picked, seams ${run.gates.seam.first.meanAbs} and ${run.gates.seam.last.meanAbs} levels (bar 3)` };
  }
  if (state === 'waiting') {
    const open = [g.inputs.from === null ? g.from : null, g.inputs.to === null ? g.to : null].filter((x): x is string => x !== null);
    return { text: open.length > 0 ? `waiting for ${open.join(', ')}` : 'cannot run', tip: `${ends}: ${reasons.join('; ')}` };
  }
  if (state === 'ready') return { text: 'ready to run', tip: `${ends}: both ends approved, no run yet (keyframes run ${g.id})` };
  if (state === 'unpicked') return { text: reasons[0] ?? 'none picked', tip: `${ends}: ${reasons.join('; ')}` };
  return { text: state, tip: `${ends}: ${reasons.join('; ')}` };
}

/** The lane for a scene: its keyframes and segments, or a quiet line that says there are none and how they are made. */
export function keyframesLane(scene: Scene): Lane {
  const track = scene.keyframes;
  if (!track || track.keyframes.length === 0) {
    return {
      key: 'keyframes',
      head: (
        <>
          <Icon name="image" />
          <span className="nm">Keyframes</span>
        </>
      ),
      body: (
        <span className="barx empty-lane" title={`Keyframes are planned with the keyframes command: ${PLAN_HINT}`}>
          None
        </span>
      ),
    };
  }
  const dur = Math.max(1, scene.durMs);
  const pct = (ms: number): string => `${Math.max(0, Math.min(100, (ms / dur) * 100))}%`;
  const at = new Map(track.keyframes.map((k) => [k.id, k.tMs]));
  const states = track.segments.map((g) => ({ g, ...segmentState(g) }));
  const stale = states.filter((s) => s.state === 'stale').length;
  const current = states.filter((s) => s.state === 'current').length;
  const approved = track.keyframes.filter((k) => k.approved !== undefined).length;
  const sorted = [...track.keyframes].sort((a, b) => a.tMs - b.tMs);

  return {
    key: 'keyframes',
    tall: true,
    head: (
      <>
        <span className="nm">Keyframes</span>
        <span className="sub" title={`${approved} of ${track.keyframes.length} keyframes approved; ${current} of ${track.segments.length} segments current`}>
          {stale > 0 ? `${stale} stale` : `${current}/${track.segments.length} current`}
        </span>
      </>
    ),
    body: (
      <div className="kfl" data-testid="keyframes">
        {states.map(({ g, state, reasons }) => {
          const a = at.get(g.from) ?? 0;
          const b = at.get(g.to) ?? a;
          const { text, tip } = segmentText(g, state, reasons);
          return (
            <span key={g.id} className={`sgm ${LOOK[state]}`} data-state={state} style={{ left: `calc(${pct(a)} + 2px)`, width: `calc(${pct(b)} - ${pct(a)} - 4px)` }} title={tip}>
              {text}
            </span>
          );
        })}
        {sorted.map((k, i) => {
          const edge = i === 0 && k.tMs <= dur * 0.05 ? ' edge0' : i === sorted.length - 1 && k.tMs >= dur * 0.95 ? ' edge1' : '';
          const when = `${k.id} at ${secText(k.tMs)} s`;
          const pick = k.approved !== undefined ? k.candidates.find((c) => c.id === k.approved) : undefined;
          const img = (src: string | undefined): React.ReactNode =>
            src ? <img src={mediaUrl(src)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} /> : null;
          if (k.approved !== undefined) {
            const locked = k.approvedSha256 !== undefined ? `, locked to ${shortHash(k.approvedSha256)}` : '';
            return (
              <span key={k.id} className={`kf ok${edge}`} style={{ left: pct(k.tMs) }} title={`${when} · approved ${k.approved}${locked}`}>
                {img(pick?.image)}
                <span className="lk">
                  <Icon name="lock" small />
                </span>
              </span>
            );
          }
          const n = k.candidates.length;
          return (
            <span key={k.id} className={`kf cand${edge}`} style={{ left: pct(k.tMs) }} title={`${when} · ${n === 0 ? 'no candidates yet' : `${n} candidate${n === 1 ? '' : 's'}, none approved`}`}>
              {img(k.candidates[0]?.image)}
              <span className="n">{n}</span>
            </span>
          );
        })}
      </div>
    ),
  };
}
