/**
 * The editor on one screen: the bar on top; the scenes on the left; the picture, its transport, the timeline of the selected scene
 * and the prompt dock in the middle; the inspector of the selected scene on the right. Every edit, from any panel, is a studio tool
 * call — the same tools the prompt and an MCP client use — and lands in the activity log.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audioTimeline, neuralPackStale } from '@masia-media-lab/spec';
import { FOOTAGE_RUNGS, isPictureQuality, namesCut, playsCut, type FootageRung, type PictureQuality } from '../src/footage';
import { callStudioTool, resetDemo, stopRun, useEditorState, useToasts, type ToolAnswer } from './api';
import { AudioMix } from './audio-mix';
import { Dock } from './Dock';
import { Icon } from './icons';
import { Inspector, type InspectorTab, type RunTool } from './Inspector';
import { keyframesLane } from './Keyframes';
import { KeysDialog } from './Keys';
import { Menu } from './Menu';
import { momentAt, sceneSpans, soundUrl, startOf, timecode, totalDurationMs } from './model';
import { SceneList } from './SceneList';
import type { VoicePick } from './SoundLanes';
import { MONITOR_KEY, monitorTimeline, parseMonitor, setTrack, type Monitor } from './sound-lanes';
import { Stage } from './Stage';
import { applyTheme, type Theme } from './theme';
import { Timeline } from './Timeline';

const MUTE_KEY = 'mml-editor-muted';
const SOUND_OPEN_KEY = 'mml-editor-sound-open';
const QUALITY_KEY = 'mml-editor-quality';
/** Keys the page answers anywhere but in a field: the shortcut card lists the same. */
const SHORTCUTS: [string, string][] = [
  ['Space', 'Play or pause'],
  ['← →', 'One frame back or on'],
  ['Shift ← →', 'One second back or on'],
  ['↑ ↓', 'The scene above or below (in the list)'],
  ['Alt ↑ ↓', 'Move the selected scene'],
  ['M', 'Sound on or off'],
  ['Ctrl ↵', 'Run the prompt'],
  ['Esc', 'Stop a running prompt'],
  ['?', 'This card'],
];

const savedAt = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** Whether a key press belongs to the control it happened in (typing, or a widget that walks with the arrows). */
function ownsKeys(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  if (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return true;
  return el.closest('[role="listbox"],[role="tablist"],[role="radiogroup"],[role="menu"]') !== null;
}

function Boot({ connected }: { connected: boolean }): React.ReactElement {
  return (
    <div className="app">
      <header className="bar">
        <h1 className="brand">Media editor</h1>
        <span className="tag">experimental</span>
        <span className="bar-sp" />
        <span className="doc-state">
          <span className="dot idle" />
          {connected ? 'Loading the film…' : 'Connecting…'}
        </span>
      </header>
      <aside className="lib" aria-label="Scenes">
        <div className="lib-head">
          <h2>Scenes</h2>
        </div>
        <div className="lib-list" aria-busy="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className="sk sk-row" style={{ height: 36 }} />
          ))}
        </div>
      </aside>
      <main className="center">
        <section className="viewer" aria-label="Preview">
          <div className="pic" style={{ aspectRatio: '16 / 9' }}>
            <div className="pic-empty">
              <b>{connected ? 'Loading the film' : 'Waiting for the editor server'}</b>
              <span>{connected ? 'The film file is being read.' : 'Start it with pnpm dev in the editor folder; this page connects by itself.'}</span>
            </div>
          </div>
        </section>
      </main>
      <aside className="insp" aria-label="Inspector">
        <div className="insp-body" aria-busy="true">
          <span className="sk sk-row" style={{ width: '60%' }} />
          <span className="sk sk-row" />
          <span className="sk sk-row" style={{ width: '80%' }} />
        </div>
      </aside>
    </div>
  );
}

export function App(): React.ReactElement {
  const { connected, spec, log, hello, fileError, run, render } = useEditorState();
  const { toasts, push } = useToasts();
  const [selected, setSelected] = useState<string | null>(null);
  const [tMs, setTMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [muted, setMuted] = useState(() => globalThis.localStorage?.getItem(MUTE_KEY) === '1');
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark'));
  const [tab, setTab] = useState<InspectorTab>('layers');
  const [layerOf, setLayerOf] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<ReadonlySet<string>>(() => new Set());
  const [keysOpen, setKeysOpen] = useState(false);
  /** The provider Keys panel (not the keyboard card above). */
  const [providerKeysOpen, setProviderKeysOpen] = useState(false);
  /** The preview's picture: auto (the rung the screen and network take) or a rung picked by hand; the page's own setting, never the film's. */
  const [quality, setQuality] = useState<PictureQuality>(() => {
    const saved = globalThis.localStorage?.getItem(QUALITY_KEY);
    return isPictureQuality(saved) ? saved : 'auto';
  });
  const [drawnRung, setDrawnRung] = useState<FootageRung | null>(null);
  const [lang, setLang] = useState<string | null>(null);
  const [monitor, setMonitor] = useState<Monitor>(() => parseMonitor(globalThis.localStorage?.getItem(MONITOR_KEY)));
  const [soundOpen, setSoundOpen] = useState(() => globalThis.localStorage?.getItem(SOUND_OPEN_KEY) !== '0');
  /** The voice clip picked on the timeline, for the Narration tab to open (`n` tells two picks of the same clip apart). */
  const [voicePick, setVoicePick] = useState<(VoicePick & { n: number }) | null>(null);
  /** Layers hidden in the preview, `<scene>/<layer>`: the page's own view, never the film. */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  // the cut's sound is the same in every rung: it is played from the smallest file, whichever picture is drawn
  const audio = useMemo(() => new AudioMix(() => new Audio(), soundUrl, setBlocked), []);
  // the playhead and the transport as of the last render, for Play pressed from the keyboard listener below
  const tNow = useRef(0);
  tNow.current = tMs;
  const playingNow = useRef(false);
  playingNow.current = playing;
  /**
   * The playing clock: film time `tMs` at wall time `at` (`performance.now()`), running at wall speed from there. Set by the press
   * (the moment the sound starts) and by a seek while playing; null while stopped. Film time now is read from it, not from the
   * last frame drawn: on a slow page a frame is drawn a good part of a second after its time, and the sound measured against
   * the frame would look that far ahead and be pulled back (see `filmNow`).
   */
  const anchor = useRef<{ tMs: number; at: number } | null>(null);
  /** Film time at this instant: the clock while playing, the playhead while stopped. */
  const filmNow = (): number => (playingNow.current && anchor.current ? anchor.current.tMs + Math.max(0, performance.now() - anchor.current.at) : tNow.current);
  const runActive = useRef(false);
  runActive.current = run.active;

  /** The language the preview speaks and the timeline shows: the one picked in the timeline's head, else the film's first. */
  const voiceLang = spec ? (lang !== null && spec.languages.includes(lang) ? lang : (spec.languages[0] ?? 'en')) : 'en';
  /** The film's whole sound in film time: the one timeline the preview plays and the timeline draws (spec/src/sound.ts). */
  const sound = useMemo(() => (spec ? audioTimeline(spec, voiceLang) : null), [spec, voiceLang]);

  // the sound follows the clock: Play starts it (togglePlay), the clock keeps it in step; while paused it waits at the playhead
  useEffect(() => {
    audio.setMuted(muted);
    globalThis.localStorage?.setItem(MUTE_KEY, muted ? '1' : '0');
  }, [audio, muted]);
  // the preview listens through the monitor (track level, mute, solo); the film and the export keep the mix the spec says
  useEffect(() => audio.setTimeline(sound ? monitorTimeline(sound, monitor) : null), [audio, sound, monitor]);
  useEffect(() => globalThis.localStorage?.setItem(MONITOR_KEY, JSON.stringify(monitor)), [monitor]);
  useEffect(() => globalThis.localStorage?.setItem(SOUND_OPEN_KEY, soundOpen ? '1' : '0'), [soundOpen]);
  useEffect(() => globalThis.localStorage?.setItem(QUALITY_KEY, quality), [quality]);
  useEffect(() => {
    audio.follow(playing ? filmNow() : tMs, playing);
  }, [audio, sound, tMs, playing, muted]);
  useEffect(() => () => audio.stop(), [audio]);
  useEffect(() => applyTheme(theme), [theme]);

  const fps = spec?.fps ?? 30;
  const total = spec ? totalDurationMs(spec) : 0;
  const step = useCallback(
    (by: number) => {
      setPlaying(false);
      setTMs((t) => Math.max(0, Math.min(Math.max(0, total - 1), t + by)));
    },
    [total],
  );

  /**
   * Play or pause, from the Play button or Space. The film opens paused at its start and plays only from here. Play starts the
   * sound inside the click or key press itself, at the playhead, so the browser (which lets a page play sound only from a
   * person's gesture) starts every clip that sounds there with the first frame, from the start, mid-film or after a seek.
   */
  const togglePlay = useCallback((): void => {
    if (playingNow.current) {
      setPlaying(false);
      return;
    }
    audio.unlock();
    audio.follow(tNow.current, true);
    anchor.current = { tMs: tNow.current, at: performance.now() };
    setPlaying(true);
  }, [audio]);

  /** Move the playhead; while playing, the clock goes on from there. */
  const seekTo = (at: number): void => {
    if (playingNow.current && anchor.current) anchor.current = { tMs: at, at: performance.now() };
    setTMs(at);
  };

  // a click or key press anywhere lets the browser play sound: a start it refused earlier may go now
  useEffect(() => {
    const first = (): void => {
      audio.unlock();
    };
    const hide = (): void => {
      if (document.hidden) setPlaying(false);
    };
    const key = (e: KeyboardEvent): void => {
      first();
      if (e.key === 'Escape') {
        if (runActive.current) void stopRun();
        setKeysOpen(false);
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || ownsKeys(e.target)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.code === 'Space' && tag !== 'BUTTON') {
        e.preventDefault();
        togglePlay();
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey) {
        e.preventDefault();
        step((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1000 : 1000 / fps));
      } else if ((e.key === 'm' || e.key === 'M') && !e.altKey) {
        setMuted((m) => !m);
      } else if (e.key === '?') {
        setKeysOpen((o) => !o);
      }
    };
    window.addEventListener('pointerdown', first);
    window.addEventListener('keydown', key);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('pointerdown', first);
      window.removeEventListener('keydown', key);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [audio, fps, step, togglePlay]);

  // keep a valid selection as the film changes under us; while the film plays, the selection follows the playhead
  useEffect(() => {
    if (!spec) return;
    if (!selected || !spec.scenes.some((s) => s.id === selected)) setSelected(spec.scenes[0]?.id ?? null);
  }, [spec, selected]);
  useEffect(() => {
    if (!spec || !playing) return;
    const at = momentAt(spec, tMs);
    if (at && at.scene.id !== selected) setSelected(at.scene.id);
  }, [spec, tMs, playing, selected]);

  // the clock runs on wall time from the press (or the last seek), the moment the sound started there. Each frame draws the film
  // at the clock's time for that frame. On a slow page the first frame comes a good part of a second after the press: a clock
  // counting from that frame ran behind the sound for the whole play, or, past DRIFT_S, the mix pulled the sound back.
  useEffect(() => {
    if (!playing) {
      anchor.current = null;
      return;
    }
    anchor.current ??= { tMs: tNow.current, at: performance.now() };
    let raf = 0;
    const frame = (now: number): void => {
      const a = anchor.current;
      if (!a) return;
      // a frame's time is when the frame began, which can be a little before the press handled inside it
      const next = a.tMs + Math.max(0, now - a.at);
      if (next >= total) {
        setPlaying(false);
        setTMs(0);
        return;
      }
      setTMs(next);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, total]);

  const version = useRef(0);
  version.current = spec?.draft.version ?? 0;

  /**
   * An edit made on the page: the same tool the model and the MCP client use, quoting the version this page last saw. A tool that
   * previews first is called twice, on the same path a model takes: the preview, then the write with the preview's planHash (the
   * person's own edit is the consent). The preview is made on the film as it is, so a film that moved on in between is refused.
   * `quiet`: the field that made the edit shows the answer itself, so no notice pops up for it.
   */
  const onTool = useCallback<RunTool>(
    async (name, args, opts = {}) => {
      let answer: ToolAnswer;
      try {
        const first = await callStudioTool(name, { ...args, expectedDraftVersion: version.current });
        answer = first;
        if (first.success && first['preview'] === true && typeof first['planHash'] === 'string') {
          answer = await callStudioTool(name, { ...args, apply: true, planHash: first['planHash'], expectedDraftVersion: first['draftVersion'] ?? version.current });
        }
      } catch (e) {
        answer = { success: false, message: e instanceof Error ? e.message : String(e) };
      }
      if (!opts.quiet) push(answer.message, !answer.success);
      return answer;
    },
    [push],
  );

  const scene = useMemo(() => spec?.scenes.find((s) => s.id === selected), [spec, selected]);
  /** The scenes with a neural pass whose control pack was rendered from other params than the scene has now. */
  const stalePacks = useMemo(() => new Set((spec?.scenes ?? []).filter((s) => (s.neural ?? []).some((p) => neuralPackStale(s, p))).map((s) => s.id)), [spec]);
  const keyframes = useMemo(() => (scene ? [keyframesLane(scene)] : []), [scene]);
  /** The film the preview draws: the film without the layers hidden with the eye in the stack. */
  const shown = useMemo(
    () => (spec && hidden.size > 0 ? { ...spec, scenes: spec.scenes.map((s) => ({ ...s, layers: s.layers.filter((l) => !hidden.has(`${s.id}/${l.id}`)) })) } : spec),
    [spec, hidden],
  );
  const hiddenHere = useMemo(() => new Set([...hidden].filter((k) => k.startsWith(`${selected}/`)).map((k) => k.slice(`${selected}/`.length))), [hidden, selected]);
  if (!spec || !shown) return <Boot connected={connected} />;

  const span = scene ? sceneSpans(spec).find((s) => s.sceneId === scene.id) : undefined;
  const localMs = span && tMs >= span.startMs && tMs < span.pauseEndMs ? Math.min(scene!.durMs, tMs - span.startMs) : null;
  const lastWrite = [...log].reverse().find((e) => e.mode === 'write' && e.version.to === spec.draft.version);
  const select = (id: string): void => {
    setSelected(id);
    const at = startOf(spec, id);
    if (at !== null) seekTo(at);
  };
  const selectLayer = (id: string): void => {
    if (scene) setLayerOf((m) => ({ ...m, [scene.id]: id }));
  };
  const pickLayer = (id: string): void => {
    if (!scene) return;
    selectLayer(id);
    setTab('layers');
  };
  const toggleLayer = (id: string): void => {
    if (!scene) return;
    const key = `${scene.id}/${id}`;
    setHidden((h) => {
      const next = new Set(h);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  return (
    <div className="app">
      <header className="bar">
        <h1 className="brand">Media editor</h1>
        <span className="tag" title="An experimental UI: it edits a JSON film spec; it is not a production editor.">
          experimental
        </span>
        <span className="bar-sep" />
        <nav className="crumbs" aria-label="Where you are">
          <span>{spec.title}</span>
          {scene ? (
            <>
              <span className="sep">/</span>
              <b>
                {scene.id} · {scene.title}
              </b>
            </>
          ) : null}
        </nav>
        <span className="bar-sp" />
        <span className="doc-state" title={connected ? 'Live: the page follows the film file, whoever edits it' : 'Disconnected from the editor server: edits wait until it is back'}>
          <span className={`dot ${connected ? 'pass' : 'fail'}`} />
          <span className="num">
            Draft v{spec.draft.version}
            {lastWrite ? ` · saved ${savedAt(lastWrite.at)}` : ''}
          </span>
          <span className="mono">{hello?.file}</span>
        </span>
        <span className="bar-sep" />
        <div className="bar-tools">
          <button type="button" className="ibtn" aria-label="Sound" aria-pressed={!muted} title={`${muted ? 'Sound off' : 'Sound on'} (M)`} onClick={() => setMuted((m) => !m)}>
            <Icon name={muted ? 'mute' : 'sound'} />
          </button>
          <button type="button" className="ibtn" aria-label={theme === 'dark' ? 'Light theme' : 'Dark theme'} title={theme === 'dark' ? 'Light theme' : 'Dark theme'} onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <span className="menu-wrap">
            <button type="button" className="ibtn" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" aria-expanded={keysOpen} onClick={() => setKeysOpen((o) => !o)}>
              <span className="q">?</span>
            </button>
            {keysOpen ? (
              <div className="pop keys" role="dialog" aria-label="Keyboard shortcuts">
                <h2>Keyboard</h2>
                <dl>
                  {SHORTCUTS.map(([k, what]) => (
                    <div key={k} style={{ display: 'contents' }}>
                      <dt>{k}</dt>
                      <dd>{what}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
          </span>
          {hello?.canReset || hello?.keysPanel ? (
            <Menu
              label="More"
              items={[
                ...(hello.keysPanel ? [{ label: 'Keys…', onPick: () => setProviderKeysOpen(true) }] : []),
                ...(hello.canReset
                  ? [
                      {
                        label: 'Reset the demo film',
                        danger: true,
                        onPick: () =>
                          void resetDemo().then(
                            (a) => push(a.ok ? 'Demo film restored, change log emptied.' : (a.help ?? 'The demo film was not restored.'), !a.ok),
                            (e: unknown) => push(e instanceof Error ? e.message : String(e), true),
                          ),
                      },
                    ]
                  : []),
              ]}
            />
          ) : null}
        </div>
      </header>
      {fileError ? (
        <p className="file-error" role="alert" data-testid="file-error">
          <Icon name="alert" />
          <span>
            The film file {hello?.file} cannot be read, so this is the last good version of the film: {fileError}
          </span>
        </p>
      ) : null}

      <SceneList
        spec={spec}
        selected={selected}
        onSelect={select}
        onReorder={(order) => void onTool('studio_scenes_order', { order })}
        onPark={(id, parked) => void onTool('studio_scene_park', { scene: id, parked })}
        onAdd={() => void onTool('studio_scene_add', { durMs: 5000, ...(selected ? { after: selected } : {}) })}
        flags={(s) => {
          const passes = s.neural ?? [];
          if (passes.length === 0) return null;
          const runs = passes.reduce((n, p) => n + p.runs.length, 0);
          const stale = stalePacks.has(s.id);
          return (
            <span className="scn-neural" title={`${passes.length} neural ${passes.length === 1 ? 'pass' : 'passes'}, ${runs} ${runs === 1 ? 'run' : 'runs'}${stale ? '; the control pack is out of date' : ''}`}>
              <Icon name="neural" small />
              {stale ? <span className="dot stale" aria-label="Control pack out of date" /> : null}
            </span>
          );
        }}
      />

      <main className="center">
        <section className="viewer" aria-label="Preview">
          <Stage spec={shown} tMs={tMs} lang={voiceLang} onMissing={(m) => setMissing(new Set(m))} quality={quality} onRung={setDrawnRung} />
          <div className="toasts" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className={`toast${t.bad ? ' bad' : ''}`}>
                <Icon name={t.bad ? 'alert' : 'check'} />
                <span>{t.text}</span>
              </div>
            ))}
          </div>
        </section>
        <div className="transport">
          <button type="button" className="ibtn" aria-label="Go to start" title="Go to the start of the film" onClick={() => { setPlaying(false); setTMs(0); }}>
            <Icon name="start" />
          </button>
          <button type="button" className="ibtn" aria-label="Previous frame" title="Previous frame (←)" onClick={() => step(-1000 / fps)}>
            <Icon name="prev" />
          </button>
          <button type="button" className="ibtn" aria-label={playing ? 'Pause' : 'Play'} title={`${playing ? 'Pause' : 'Play'} (Space)`} onClick={togglePlay}>
            <Icon name={playing ? 'pause' : 'play'} />
          </button>
          <button type="button" className="ibtn" aria-label="Next frame" title="Next frame (→)" onClick={() => step(1000 / fps)}>
            <Icon name="next" />
          </button>
          <span className="tc" title="Time in the selected scene">
            {timecode(localMs ?? 0)} <span className="of">/ {timecode(scene?.durMs ?? 0)}</span>
          </span>
          <span className="tc-film clock" title="Time in the whole film">
            film {timecode(tMs)} / {timecode(total)}
          </span>
          <span className="sp" />
          {blocked && playing && !muted ? (
            <span className="pill" data-testid="sound-pill">
              The browser keeps the sound off until you click: click anywhere
            </span>
          ) : null}
          {playsCut(shown) ? (
            <label className="fld quality" title="The picture of the published cut the preview streams where the cut is turned on: auto takes the rung as tall as the picture on your screen that your network carries; 540p is the smallest download. A scene's own clips are published as one file each and are drawn as they are. The film file is not changed.">
              <span className="u">Quality</span>
              <select aria-label="Preview quality" data-testid="quality" value={quality} onChange={(e) => isPictureQuality(e.target.value) && setQuality(e.target.value)}>
                <option value="auto">Auto{quality === 'auto' && drawnRung ? ` · ${drawnRung}` : ''}</option>
                {[...FOOTAGE_RUNGS].reverse().map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          ) : namesCut(shown) ? (
            // the cut is parked everywhere: what is on the screen is the scenes' own clips, one published file each, so nothing to pick
            <label className="fld quality" title="The scenes draw their own published clips and pictures, each published as one file: the preview draws them as they are, so there is no quality to pick. The published cut, at 540p, 720p or 1080p, is parked: turn it on in a scene's layers and this setting picks its rung.">
              <span className="u">Quality</span>
              <select aria-label="Preview quality" data-testid="quality" value="published" disabled>
                <option value="published">As published</option>
              </select>
            </label>
          ) : null}
        </div>
        <Timeline
          spec={spec}
          scene={scene}
          tMs={tMs}
          selectedLayer={scene ? (layerOf[scene.id] ?? null) : null}
          onSeek={(at, id) => {
            seekTo(at);
            setSelected(id);
          }}
          onPickLayer={pickLayer}
          extra={keyframes}
          hiddenLayers={hiddenHere}
          sound={
            sound
              ? {
                  timeline: sound,
                  lang: voiceLang,
                  onLang: setLang,
                  monitor,
                  onMonitor: (kind, change) => setMonitor((m) => setTrack(m, kind, change)),
                  open: soundOpen,
                  onOpen: setSoundOpen,
                  onPickVoice: (pick) => {
                    setVoicePick((v) => ({ ...pick, n: (v?.n ?? 0) + 1 }));
                    setTab('narration');
                  },
                  onSentenceTime: async (sceneId, sentence, time) => (await onTool('studio_sentence_set', { scene: sceneId, sentence, ...time })).success,
                }
              : undefined
          }
        />
        <Dock hello={hello} run={run} log={log} onKeys={() => setProviderKeysOpen(true)} />
      </main>

      <Inspector
        spec={spec}
        scene={scene}
        hello={hello}
        render={render}
        onTool={onTool}
        tab={tab}
        onTab={setTab}
        layerId={scene ? (layerOf[scene.id] ?? null) : null}
        onPickLayer={pickLayer}
        onSelectLayer={selectLayer}
        localMs={localMs}
        missing={missing}
        log={log}
        lang={voiceLang}
        voicePick={voicePick && voicePick.sceneId === scene?.id ? voicePick : null}
        hiddenLayers={hiddenHere}
        onToggleLayer={toggleLayer}
        tabMark={(t) => (t === 'neural' && scene && stalePacks.has(scene.id) ? <span className="dot stale" title="The control pack is out of date" /> : null)}
      />
      {hello?.keysPanel ? <KeysDialog open={providerKeysOpen} onClose={() => setProviderKeysOpen(false)} /> : null}
    </div>
  );
}
