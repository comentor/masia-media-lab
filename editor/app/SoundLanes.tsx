/**
 * The sound group of the timeline: one lane per track of the film's sound timeline (voice, effects, footage sound, bed), drawn from
 * the same `audioTimeline` the preview plays. A lane's head carries the monitor (level, mute, solo: how the page listens, never the
 * film). A voice clip opens its sentence and take in the Narration tab; a footage clip selects its video layer. The group folds to
 * one overview row.
 */
import { AUDIO_TRACKS, type AudioTimeline, type AudioTrackKind } from '@masia-media-lab/spec';
import { useEffect, useState } from 'react';
import { Icon } from './icons';
import { usePeaks } from './peaks';
import { MONITOR_DB, TRACK_LANES, clipLabel, emptyLane, envelopeIn, laneClips, sentenceAt, waveColumns, type LaneClip, type Monitor, type TrackMonitor } from './sound-lanes';

/** A voice clip was picked: the take, and the sentence under the pointer. */
export interface VoicePick {
  sceneId: string;
  lang: string;
  takeId: string;
  /** Set for a sentence's own take; a scene take has none. */
  takeSentenceId?: string;
  /** The sentence the click was on. */
  sentenceId?: string;
}

interface Props {
  sound: AudioTimeline;
  sceneId: string;
  /** The languages the scene has a voice take in (sceneTakeLangs). */
  takeLangs: string[];
  sceneStartMs: number;
  durMs: number;
  monitor: Monitor;
  onMonitor: (kind: AudioTrackKind, change: Partial<TrackMonitor>) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  onPickVoice: (pick: VoicePick) => void;
  onPickLayer: (layerId: string) => void;
  scrub: React.HTMLAttributes<HTMLElement>;
}

const pctOf = (ms: number, dur: number): number => Math.max(0, Math.min(100, (ms / dur) * 100));
const place = (lc: Pick<LaneClip, 'fromMs' | 'toMs'>, dur: number): React.CSSProperties => ({ left: `${pctOf(lc.fromMs, dur)}%`, width: `${pctOf(lc.toMs, dur) - pctOf(lc.fromMs, dur)}%` });

export function SoundLanes({ sound, sceneId, takeLangs, sceneStartMs, durMs, monitor, onMonitor, open, onOpen, onPickVoice, onPickLayer, scrub }: Props): React.ReactElement {
  const lanes = AUDIO_TRACKS.map((kind) => ({ kind, clips: laneClips(sound.tracks.find((t) => t.kind === kind)?.clips ?? [], sceneId, sceneStartMs, durMs) }));
  const anySolo = AUDIO_TRACKS.some((k) => monitor[k].solo);
  const count = lanes.reduce((n, l) => n + l.clips.length, 0);
  return (
    <>
      <div className="lh sgrp">
        <button type="button" className="sgrp-t" aria-expanded={open} aria-label="Sound tracks" title={open ? 'Fold the sound tracks' : 'Show the sound tracks'} onClick={() => onOpen(!open)}>
          <Icon name="chev" small />
          <span className="nm">Sound</span>
          <span className="sub">{sound.lang.toUpperCase()}</span>
        </button>
      </div>
      <div className="lb lane sgrp" {...scrub}>
        {open ? (
          count === 0 ? <span className="sgrp-note">No sound in this scene yet</span> : null
        ) : (
          lanes.map((l, row) =>
            l.clips.map((lc) => <i key={lc.clip.id} className={`amini ${l.kind}${lc.clip.stale ? ' stale' : ''}${lc.clip.muted ? ' muted' : ''}`} style={{ ...place(lc, durMs), top: 3 + row * 4 }} />),
          )
        )}
      </div>
      {open
        ? lanes.map(({ kind, clips }) => {
            const m = monitor[kind];
            const silent = anySolo ? !m.solo : m.mute;
            const lane = TRACK_LANES[kind];
            return (
              <div key={kind} style={{ display: 'contents' }}>
                <div className={`lh snd${silent ? ' silent' : ''}`}>
                  <span className="nm" title={lane.title}>
                    {lane.label}
                  </span>
                  <span className="mon">
                    <DbInput label={lane.label} value={m.db} onCommit={(db) => onMonitor(kind, { db })} />
                    <button type="button" className="ms" aria-pressed={m.mute} aria-label={`Mute ${lane.label}`} title={`Mute ${lane.label} in the preview`} onClick={() => onMonitor(kind, { mute: !m.mute })}>
                      M
                    </button>
                    <button type="button" className="ms solo" aria-pressed={m.solo} aria-label={`Solo ${lane.label}`} title={`Hear only the soloed tracks in the preview`} onClick={() => onMonitor(kind, { solo: !m.solo })}>
                      S
                    </button>
                  </span>
                </div>
                <div className={`lb lane snd${silent ? ' silent' : ''}`} data-track={kind} {...scrub}>
                  {clips.length === 0 ? <EmptyLane {...emptyLane(kind, sound.lang, takeLangs)} /> : null}
                  {clips.map((lc) => (
                    <Clip key={lc.clip.id} lc={lc} durMs={durMs} sceneId={sceneId} sceneStartMs={sceneStartMs} onPickVoice={onPickVoice} onPickLayer={onPickLayer} />
                  ))}
                </div>
              </div>
            );
          })
        : null}
    </>
  );
}

function EmptyLane({ text, hint }: { text: string; hint: string }): React.ReactElement {
  return (
    <span className="barx empty-lane" title={hint}>
      {text}
    </span>
  );
}

function Clip({ lc, durMs, sceneId, sceneStartMs, onPickVoice, onPickLayer }: { lc: LaneClip; durMs: number; sceneId: string; sceneStartMs: number; onPickVoice: (p: VoicePick) => void; onPickLayer: (id: string) => void }): React.ReactElement {
  const c = lc.clip;
  const label = clipLabel(c);
  const cls = `aclip ${c.track}${c.stale ? ' stale' : ''}${c.muted ? ' muted' : ''}${lc.cutStart ? ' cut0' : ''}${lc.cutEnd ? ' cut1' : ''}`;
  const tip = `${label} · ${(lc.fromMs / 1000).toFixed(2)}–${(lc.toMs / 1000).toFixed(2)} s${c.gainDb !== 0 ? ` · ${c.gainDb} dB` : ''}${c.stale ? ' · the take reads other words than the text has now' : ''}`;
  const inner = (
    <>
      {c.track === 'bed' ? <Envelope lc={lc} sceneStartMs={sceneStartMs} durMs={durMs} /> : <Wave lc={lc} />}
      {lc.marks.slice(1).map((m) => (
        <i key={`${m.sentenceId ?? ''}${m.startMs}`} className="mk" style={{ left: `${((m.startMs - lc.fromMs) / Math.max(1, lc.toMs - lc.fromMs)) * 100}%` }} />
      ))}
      <span className="cl">{label}</span>
    </>
  );
  if (c.track === 'voice' && c.takeId && c.lang) {
    return (
      <button
        type="button"
        className={cls}
        style={place(lc, durMs)}
        title={tip}
        aria-label={`Voice ${label}`}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const at = lc.fromMs + (box.width > 0 && e.detail > 0 ? ((e.clientX - box.left) / box.width) * (lc.toMs - lc.fromMs) : 0);
          onPickVoice({ sceneId, lang: c.lang!, takeId: c.takeId!, ...(c.sentenceId ? { takeSentenceId: c.sentenceId } : {}), ...(sentenceAt(lc, at) ? { sentenceId: sentenceAt(lc, at)! } : {}) });
        }}
      >
        {inner}
      </button>
    );
  }
  if (c.track === 'footage' && c.layerId) {
    return (
      <button type="button" className={cls} style={place(lc, durMs)} title={tip} aria-label={`Footage sound ${label}`} onClick={() => onPickLayer(c.layerId!)}>
        {inner}
      </button>
    );
  }
  return (
    <span className={cls} style={place(lc, durMs)} title={tip}>
      {inner}
    </span>
  );
}

/** The clip's waveform, from its peaks; nothing while they are read or for a file without any. */
function Wave({ lc }: { lc: LaneClip }): React.ReactElement | null {
  const peaks = usePeaks(lc.clip);
  if (!peaks) return null;
  const cols = Math.max(8, Math.min(600, Math.round((lc.toMs - lc.fromMs) / 25)));
  const columns = waveColumns(peaks, lc.fileFromMs, lc.fileToMs, cols);
  const d = columns.map(([lo, hi], i) => `M${i + 0.5} ${(1 - Math.max(hi, 0.02)).toFixed(3)}V${(1 - Math.min(lo, -0.02)).toFixed(3)}`).join('');
  return (
    <svg className="wave" viewBox={`0 0 ${cols} 2`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

/** The bed's gain over the scene: its fades and the duck under the voice. */
function Envelope({ lc, sceneStartMs, durMs }: { lc: LaneClip; sceneStartMs: number; durMs: number }): React.ReactElement {
  const pts = envelopeIn(lc.clip.envelope, sceneStartMs, durMs).filter((p) => p.tMs >= lc.fromMs && p.tMs <= lc.toMs);
  const span = Math.max(1, lc.toMs - lc.fromMs);
  const line = pts.map((p) => `${(((p.tMs - lc.fromMs) / span) * 100).toFixed(2)},${(1 - p.gain).toFixed(3)}`).join(' ');
  return (
    <svg className="env" viewBox="0 0 100 1" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <polygon points={`0,1 ${line} 100,1`} />
      <polyline points={line} />
    </svg>
  );
}

/** A track's level, dB, typed in its lane's head. */
function DbInput({ label, value, onCommit }: { label: string; value: number; onCommit: (db: number) => void }): React.ReactElement {
  const shown = value === 0 ? '0' : value > 0 ? `+${value}` : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = (): void => {
    const n = Number(text.replace(/^\+/, ''));
    if (text.trim() === '' || !Number.isFinite(n)) return setText(shown);
    if (n !== value) onCommit(n);
    else setText(shown);
  };
  return (
    <input
      className="db"
      value={text}
      inputMode="decimal"
      aria-label={`${label} level, dB`}
      title={`${label} level in the preview, dB (${MONITOR_DB.min} to +${MONITOR_DB.max})`}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(shown);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
