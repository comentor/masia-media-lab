import { sceneSpans, totalDurationMs, type FilmSpec } from '@masia-media-lab/spec';
import { clock } from './model';

interface Props {
  spec: FilmSpec;
  tMs: number;
  selected: string | null;
  onSeek: (tMs: number, sceneId: string) => void;
}

/** The played scenes laid end to end at true scale: scene bodies, their pauses, sentence ticks, Masia's span, the music bed. */
export function Timeline({ spec, tMs, selected, onSeek }: Props): React.ReactElement {
  const total = Math.max(1, totalDurationMs(spec));
  const spans = sceneSpans(spec);
  const pct = (ms: number): string => `${(ms / total) * 100}%`;

  return (
    <div className="timeline" data-testid="timeline">
      <div
        className="track"
        onPointerDown={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const at = Math.min(total - 1, Math.max(0, ((e.clientX - box.left) / box.width) * total));
          const hit = spans.find((s) => at >= s.startMs && at < s.pauseEndMs);
          if (hit) onSeek(at, hit.sceneId);
        }}
      >
        {spans.map((span) => {
          const scene = spec.scenes[span.index];
          if (!scene) return null;
          return (
            <div key={span.sceneId} className={`seg${span.sceneId === selected ? ' sel' : ''}`} style={{ left: pct(span.startMs), width: pct(span.pauseEndMs - span.startMs) }}>
              <div className="body" style={{ width: `${(scene.durMs / (scene.durMs + scene.pauseMs)) * 100}%` }}>
                <span className="id">{scene.id}</span>
                {scene.sentences.map((s) => (
                  <i key={s.id} className="tick" style={{ left: `${(s.startMs / scene.durMs) * 100}%` }} />
                ))}
                {scene.masia ? (
                  <b className="masia" style={{ left: `${(scene.masia.startMs / scene.durMs) * 100}%`, width: `${((scene.masia.endMs - scene.masia.startMs) / scene.durMs) * 100}%` }} />
                ) : null}
              </div>
            </div>
          );
        })}
        {spec.bed ? <div className="bed" title={`bed ${spec.bed.gainDb} dB`} /> : null}
        <div className="playhead" style={{ left: pct(tMs) }} />
      </div>
      <div className="scale">
        <span>0:00</span>
        <span>{clock(tMs)} / {clock(total)}</span>
      </div>
    </div>
  );
}
