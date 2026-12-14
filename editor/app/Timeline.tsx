/**
 * The timeline: the whole film on one row (a click puts the playhead anywhere in it; its head picks the language the preview speaks),
 * then the selected scene at full width — its ruler, one lane per layer (top of the stack first), Masia, the narration (drag a
 * sentence's edge to retime it), the sound tracks of the film's one sound timeline, the camera keys and whatever lanes the caller adds.
 */
import { sceneSpans, totalDurationMs, type AudioTimeline, type AudioTrackKind, type FilmSpec, type Layer, type Scene } from '@masia-media-lab/spec';
import { useEffect, useRef, useState } from 'react';
import { Icon, kindIcon } from './icons';
import { basenameOf, langName, pickLang, topFirst } from './model';
import { SoundLanes, type VoicePick } from './SoundLanes';
import { sceneTakeLangs, type Monitor, type TrackMonitor } from './sound-lanes';

/** The sound part of the timeline: the timeline the preview plays, the language it speaks, and the monitor it listens through. */
export interface TimelineSound {
  timeline: AudioTimeline;
  lang: string;
  onLang: (lang: string) => void;
  monitor: Monitor;
  onMonitor: (kind: AudioTrackKind, change: Partial<TrackMonitor>) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  onPickVoice: (pick: VoicePick) => void;
  /** A sentence's edge was dragged: the edit, through the same tool the model uses; false when it was refused. */
  onSentenceTime: (sceneId: string, sentenceId: string, time: { startMs: number } | { endMs: number }) => Promise<boolean>;
}

interface Props {
  spec: FilmSpec;
  scene: Scene | undefined;
  tMs: number;
  selectedLayer: string | null;
  onSeek: (filmMs: number, sceneId: string) => void;
  onPickLayer: (layerId: string) => void;
  /** More lanes under the camera, such as the keyframes: each a head and a body. */
  extra?: { key: string; head: React.ReactNode; body: React.ReactNode; tall?: boolean }[];
  sound?: TimelineSound;
  /** Layers hidden in the preview (the eye in the stack): their bars are dimmed. */
  hiddenLayers?: ReadonlySet<string>;
}

/** Sentence edges move in steps of this many ms. */
const EDGE_STEP_MS = 10;
/** The shortest a sentence gets by a drag, ms. */
const EDGE_MIN_MS = 100;

function barText(layer: Layer): string {
  if (layer.kind === 'procedural') return layer.generator ?? 'engine';
  if (layer.kind === 'text') return Object.values(layer.text?.value ?? {})[0] ?? 'text';
  return basenameOf(layer.src);
}

/** How many layers that play the timeline shows before it folds the rest into one row. */
export const LAYER_ROWS = 5;

/** Ruler steps for a scene this long: a tick every `tick` ms, a number every `label` ms. */
function rulerSteps(durMs: number): { tick: number; label: number } {
  if (durMs <= 12_000) return { tick: 1000, label: 2000 };
  if (durMs <= 30_000) return { tick: 1000, label: 5000 };
  if (durMs <= 90_000) return { tick: 5000, label: 10_000 };
  return { tick: 10_000, label: 30_000 };
}

export function Timeline({ spec, scene, tMs, selectedLayer, onSeek, onPickLayer, extra = [], sound, hiddenLayers }: Props): React.ReactElement {
  const total = Math.max(1, totalDurationMs(spec));
  const spans = sceneSpans(spec);
  const span = scene ? spans.find((s) => s.sceneId === scene.id) : undefined;
  const dur = Math.max(1, scene?.durMs ?? 1);
  const pct = (ms: number): string => `${Math.max(0, Math.min(100, (ms / dur) * 100))}%`;
  const local = span && tMs >= span.startMs && tMs < span.pauseEndMs ? Math.min(dur, tMs - span.startMs) : null;
  const scrubbing = useRef(false);
  /** A sentence edge being dragged: where it is now, scene ms (the film keeps the old time until the edit is written). */
  const [drag, setDrag] = useState<{ sentenceId: string; edge: 'startMs' | 'endMs'; ms: number; moved: boolean } | null>(null);
  const dragBox = useRef<DOMRect | null>(null);
  const lang = sound?.lang ?? spec.languages[0] ?? 'en';

  /** Film time under the pointer on the film row. */
  const seekFilm = (e: React.PointerEvent<HTMLDivElement>): void => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = Math.min(total - 1, Math.max(0, ((e.clientX - box.left) / box.width) * total));
    const hit = spans.find((s) => at >= s.startMs && at < s.pauseEndMs);
    if (hit) onSeek(at, hit.sceneId);
  };
  /** Scene time under the pointer on the ruler or a lane; a parked scene has no film time to go to. */
  const seekLocal = (e: React.PointerEvent<HTMLElement>): void => {
    if (!span || !scene) return;
    const box = e.currentTarget.getBoundingClientRect();
    const at = Math.min(dur - 1, Math.max(0, ((e.clientX - box.left) / box.width) * dur));
    onSeek(span.startMs + at, scene.id);
  };
  const scrub = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest('button, input, select, [data-edge]')) return;
      scrubbing.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      seekLocal(e);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (scrubbing.current) seekLocal(e);
    },
    onPointerUp: () => {
      scrubbing.current = false;
    },
  };

  const steps = rulerSteps(dur);
  const ticks: number[] = [];
  for (let t = 0; t <= dur; t += steps.tick) ticks.push(t);
  const all = scene ? topFirst(scene.layers) : [];
  // A scene of many layers (the highway has thirty) would push the sound lanes out of view: the timeline shows the first
  // LAYER_ROWS layers that play, the selected one, and one row that opens the rest (the parked ones are always among the rest).
  const [allRows, setAllRows] = useState(false);
  useEffect(() => setAllRows(false), [scene?.id]);
  const playing = all.filter((l) => !l.parked);
  const shown = allRows ? all : all.filter((l) => (!l.parked && playing.indexOf(l) < LAYER_ROWS) || l.id === selectedLayer);
  const layers = shown;
  const rest = all.length - shown.length;
  const restParked = all.filter((l) => l.parked && !shown.includes(l)).length;
  const keys = scene?.camera.keys ?? [];
  const edge = (ms: number): string => (ms <= 0 ? ' edge0' : ms >= dur ? ' edge1' : '');

  /** A drag on one edge of a sentence's bar: it follows the pointer, and on release the edge is set by `studio_sentence_set`. */
  const edgeDrag = (sentenceId: string, which: 'startMs' | 'endMs', from: number, other: number) => ({
    'data-edge': which,
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      e.preventDefault();
      dragBox.current = (e.currentTarget.closest('.lb') as HTMLElement | null)?.getBoundingClientRect() ?? null;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ sentenceId, edge: which, ms: from, moved: false });
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const box = dragBox.current;
      if (!box || drag?.sentenceId !== sentenceId || drag.edge !== which) return;
      let ms = Math.round((((e.clientX - box.left) / box.width) * dur) / EDGE_STEP_MS) * EDGE_STEP_MS;
      ms = which === 'startMs' ? Math.max(0, Math.min(other - EDGE_MIN_MS, ms)) : Math.min(dur, Math.max(other + EDGE_MIN_MS, ms));
      if (ms !== drag.ms) setDrag({ ...drag, ms, moved: true });
    },
    onPointerUp: () => {
      const d = drag;
      dragBox.current = null;
      if (!d || !d.moved || d.ms === from || !scene || !sound) return setDrag(null);
      void sound.onSentenceTime(scene.id, sentenceId, which === 'startMs' ? { startMs: d.ms } : { endMs: d.ms }).finally(() => setDrag(null));
    },
  });

  return (
    <div className="tl" data-testid="timeline" style={local !== null ? ({ ['--ph' as string]: String(local / dur) } as React.CSSProperties) : undefined}>
      {/* the rows sit in their own grid, so the playhead spans all of them however far the timeline is scrolled */}
      <div className="tl-g">
        <div className="lh top">
          <span className="nm">Film</span>
          {sound && spec.languages.length > 1 ? (
            <select className="lang-pick" aria-label="Language" title="The language the preview speaks and the timeline shows" value={lang} onChange={(e) => sound.onLang(e.target.value)}>
              {spec.languages.map((l) => (
                <option key={l} value={l} title={langName(l)}>
                  {l.toUpperCase()}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        <div className="lb top">
          <div className="film track" onPointerDown={seekFilm}>
            {spans.map((s) => {
              const sc = spec.scenes[s.index];
              if (!sc) return null;
              return (
                <button
                  key={s.sceneId}
                  type="button"
                  tabIndex={-1}
                  className={`fs${s.sceneId === scene?.id ? ' sel' : ''}`}
                  style={{ flex: `${s.pauseEndMs - s.startMs} 1 0` }}
                  title={`${sc.id} · ${sc.title}`}
                  onClick={(e) => e.detail === 0 && onSeek(s.startMs, s.sceneId)}
                >
                  {sc.id}
                </button>
              );
            })}
            <i className="fph" style={{ left: `${(tMs / total) * 100}%` }} />
          </div>
        </div>

        <div className="lh top2">
          <span className="nm">{scene ? `${scene.id} · seconds` : 'Seconds'}</span>
        </div>
        <div className="lb top2 ruler" {...scrub}>
          {ticks.map((t) => (
            <i key={t} className={`tk${t % steps.label === 0 ? ' lbl' : ''}`} style={{ left: pct(t) }} />
          ))}
          {ticks
            .filter((t) => t % steps.label === 0 && t < dur - steps.label / 3)
            .map((t) => (
              <span key={`l${t}`} className="tl-l" style={{ left: pct(t) }}>
                {t / 1000}
              </span>
            ))}
        </div>

        {layers.map((layer) => {
          const sel = layer.id === selectedLayer;
          const off = hiddenLayers?.has(layer.id) ?? false;
          return (
            <LaneRow key={layer.id} head={<><Icon name={kindIcon(layer.kind)} /><span className="nm">{layer.id}</span></>} sel={sel} scrub={scrub}>
              <button
                type="button"
                className={`barx${sel ? ' sel' : ''}${off ? ' off' : ''}${layer.parked ? ' parked' : ''}`}
                style={{ left: pct(layer.startMs), width: `calc(${pct(layer.endMs)} - ${pct(layer.startMs)})` }}
                title={`${layer.id} · ${(layer.startMs / 1000).toFixed(2)}–${(layer.endMs / 1000).toFixed(2)} s${layer.parked ? ' · parked: not drawn' : ''}`}
                onClick={() => onPickLayer(layer.id)}
              >
                <span>{barText(layer)}</span>
              </button>
            </LaneRow>
          );
        })}

        {rest > 0 || allRows ? (
          <LaneRow head={<span className="nm more">{allRows ? 'Fewer layers' : `${rest} more`}</span>} scrub={scrub}>
            <button type="button" className="barx more-rows" aria-expanded={allRows} onClick={() => setAllRows((v) => !v)}>
              <span>{allRows ? `Show the first ${LAYER_ROWS} layers that play` : `Show all ${all.length} layers${restParked > 0 ? ` · ${restParked} parked` : ''}`}</span>
            </button>
          </LaneRow>
        ) : null}

        {scene?.masia ? (
          <LaneRow head={<><Icon name="person" /><span className="nm">Masia</span></>} scrub={scrub}>
            <span className="barx" style={{ left: pct(scene.masia.startMs), width: `calc(${pct(scene.masia.endMs)} - ${pct(scene.masia.startMs)})` }}>
              <span>on screen</span>
            </span>
          </LaneRow>
        ) : null}

        {scene ? (
          <LaneRow head={<><Icon name="text" /><span className="nm">Narration</span></>} scrub={scrub}>
            {scene.sentences.length === 0 ? <span className="barx empty-lane">Silent</span> : null}
            {scene.sentences.map((s) => {
              const own = s.text[lang];
              const text = own ?? pickLang(s.text, spec.languages);
              const startMs = drag?.sentenceId === s.id && drag.edge === 'startMs' ? drag.ms : s.startMs;
              const endMs = drag?.sentenceId === s.id && drag.edge === 'endMs' ? drag.ms : s.endMs;
              const tip = `${s.id} · ${(startMs / 1000).toFixed(2)}–${(endMs / 1000).toFixed(2)} s · ${own === undefined ? `no ${langName(lang)} text; ` : ''}${text}`;
              return (
                <span key={s.id} className={`barx nar${own === undefined ? ' other' : ''}${drag?.sentenceId === s.id ? ' drag' : ''}`} style={{ left: pct(startMs), width: `calc(${pct(endMs)} - ${pct(startMs)} - 2px)` }} title={tip}>
                  <span className="nar-t">{text}</span>
                  {sound ? (
                    <>
                      <i className="nar-e l" title={`Drag: when ${s.id} starts`} {...edgeDrag(s.id, 'startMs', s.startMs, s.endMs)} />
                      <i className="nar-e r" title={`Drag: when ${s.id} ends`} {...edgeDrag(s.id, 'endMs', s.endMs, s.startMs)} />
                    </>
                  ) : null}
                </span>
              );
            })}
          </LaneRow>
        ) : null}

        {scene && span && sound ? (
          <SoundLanes
            sound={sound.timeline}
            sceneId={scene.id}
            takeLangs={sceneTakeLangs(scene)}
            sceneStartMs={span.startMs}
            durMs={dur}
            monitor={sound.monitor}
            onMonitor={sound.onMonitor}
            open={sound.open}
            onOpen={sound.onOpen}
            onPickVoice={sound.onPickVoice}
            onPickLayer={onPickLayer}
            scrub={scrub}
          />
        ) : null}

        {scene ? (
          <LaneRow head={<><Icon name="key" /><span className="nm">Camera</span></>} scrub={scrub}>
            {keys.length === 0 ? <span className="barx empty-lane">Static</span> : null}
            {keys.slice(1).map((k, i) => (
              <i key={`c${k.tMs}`} className="cline" style={{ left: pct(keys[i]!.tMs), width: `calc(${pct(k.tMs)} - ${pct(keys[i]!.tMs)})` }} />
            ))}
            {keys.map((k) => (
              <i key={k.tMs} className={`ckey${edge(k.tMs)}`} style={{ left: pct(k.tMs) }} title={`${(k.tMs / 1000).toFixed(2)} s · zoom ${k.zoom}`} />
            ))}
          </LaneRow>
        ) : null}

        {extra.map((lane) => (
          <LaneRow key={lane.key} head={lane.head} scrub={scrub} tall={lane.tall}>
            {lane.body}
          </LaneRow>
        ))}

        {local !== null ? <i className="ph" /> : null}
      </div>
    </div>
  );
}

function LaneRow({ head, sel, tall, scrub, children }: { head: React.ReactNode; sel?: boolean; tall?: boolean | undefined; scrub: React.HTMLAttributes<HTMLElement>; children: React.ReactNode }): React.ReactElement {
  return (
    <>
      <div className={`lh${sel ? ' sel' : ''}${tall ? ' tall' : ''}`}>{head}</div>
      <div className={`lb lane${tall ? ' tall' : ''}`} {...scrub}>
        {children}
      </div>
    </>
  );
}
