import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audioAt } from '../src/footage';
import { callStudioTool, resetDemo, useEditorState, useToasts, type Hello } from './api';
import { ChangeLog } from './ChangeLog';
import { FootageAudio } from './footage-audio';
import { Inspector } from './Inspector';
import { clock, totalDurationMs, startOf } from './model';
import { PromptBox } from './PromptBox';
import { SceneList } from './SceneList';
import { Stage } from './Stage';
import { Timeline } from './Timeline';

const MUTE_KEY = 'mml-editor-muted';

/** Who answers the prompt box, as the header names it. */
function promptMode(hello: Hello | null): { text: string; title: string; on: boolean } {
  if (!hello) return { text: 'Prompt: …', title: '', on: false };
  const llm = hello.llm;
  if (!llm.configured) return { text: 'Prompt: off', title: llm.help, on: false };
  return llm.mode === 'api'
    ? { text: `Prompt: ${llm.label}`, title: 'The prompt box runs on ANTHROPIC_API_KEY.', on: true }
    : { text: 'Prompt: Claude Code', title: 'No API key: the prompt box runs through your Claude Code sign-in, with the MCP server of this editor.', on: true };
}

export function App(): React.ReactElement {
  const { connected, spec, log, hello, fileError, run } = useEditorState();
  const { toasts, push } = useToasts();
  const [selected, setSelected] = useState<string | null>(null);
  const [tMs, setTMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [muted, setMuted] = useState(() => globalThis.localStorage?.getItem(MUTE_KEY) === '1');
  const audio = useMemo(() => new FootageAudio(new Audio(), setBlocked), []);
  const touched = useRef(false);
  const autoplayed = useRef(false);

  // the sound follows the clock: nothing here starts it on its own except the clock moving
  useEffect(() => {
    audio.setMuted(muted);
    globalThis.localStorage?.setItem(MUTE_KEY, muted ? '1' : '0');
  }, [audio, muted]);
  useEffect(() => {
    if (spec) audio.follow(audioAt(spec, tMs), playing);
  }, [audio, spec, tMs, playing, muted]);
  useEffect(() => () => audio.stop(), [audio]);

  // the first click or key press is what lets the browser play sound; it also means the person has taken over from autoplay
  useEffect(() => {
    const first = (): void => {
      touched.current = true;
      audio.unlock();
    };
    const hide = (): void => {
      if (document.hidden) setPlaying(false);
    };
    const key = (e: KeyboardEvent): void => {
      first();
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.code === 'Space' && tag !== 'TEXTAREA' && tag !== 'INPUT' && tag !== 'BUTTON') {
        e.preventDefault();
        setPlaying((p) => !p);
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
  }, [audio]);

  /** The first picture is on the canvas: start the film, unless the person already took hold of the controls. */
  const onStageReady = useCallback(() => {
    if (autoplayed.current || touched.current) return;
    autoplayed.current = true;
    setPlaying(true);
  }, []);

  // keep a valid selection as the film changes under us
  useEffect(() => {
    if (!spec) return;
    if (!selected || !spec.scenes.some((s) => s.id === selected)) setSelected(spec.scenes[0]?.id ?? null);
  }, [spec, selected]);

  const total = spec ? totalDurationMs(spec) : 0;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const frame = (now: number): void => {
      const dt = now - last;
      last = now;
      setTMs((t) => {
        const next = t + dt;
        if (next >= total) {
          setPlaying(false);
          return 0;
        }
        return next;
      });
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
   */
  const onTool = useCallback(
    (name: string, args: Record<string, unknown>) => {
      const run = async (): Promise<void> => {
        const first = await callStudioTool(name, { ...args, expectedDraftVersion: version.current });
        if (first.success && first['preview'] === true && typeof first['planHash'] === 'string') {
          const done = await callStudioTool(name, { ...args, apply: true, planHash: first['planHash'], expectedDraftVersion: first['draftVersion'] ?? version.current });
          push(done.message, !done.success);
          return;
        }
        push(first.message, !first.success);
      };
      run().catch((e: unknown) => push(e instanceof Error ? e.message : String(e), true));
    },
    [push],
  );

  const scene = useMemo(() => spec?.scenes.find((s) => s.id === selected), [spec, selected]);
  const mode = promptMode(hello);

  if (!spec) {
    return <div className="boot">{connected ? 'Loading the film…' : 'Waiting for the editor server…'}</div>;
  }

  return (
    <div className="app">
      <header>
        <h1>Media editor</h1>
        <span className="badge" title="This is an experimental UI: it edits a JSON film spec, it is not a production editor.">experimental</span>
        <span className="muted film">{spec.title}</span>
        <span className="spacer" />
        <span className={`mode-chip ${mode.on ? 'on' : 'off'}`} title={mode.title} data-testid="prompt-mode">{mode.text}</span>
        <button type="button" className="mini" aria-pressed={muted} onClick={() => setMuted((m) => !m)} title="Mute or unmute the film's own sound">{muted ? 'Sound off' : 'Sound on'}</button>
        <span className="muted">{hello?.file} · draft v{spec.draft.version}</span>
        <span className={`dot ${connected ? 'on' : 'off'}`} title={connected ? 'live: watching the film file' : 'disconnected'} />
        {hello?.canReset ? (
          <button
            type="button"
            className="mini"
            onClick={() =>
              void resetDemo().then(
                (a) => push(a.ok ? 'Demo film restored, change log emptied.' : (a.help ?? 'The demo film was not restored.'), !a.ok),
                (e: unknown) => push(e instanceof Error ? e.message : String(e), true),
              )
            }
          >
            reset demo
          </button>
        ) : null}
      </header>
      {fileError ? (
        <p className="help file-error" role="alert" data-testid="file-error">
          The film file {hello?.file} cannot be read, so this is the last good version of the film: {fileError}
        </p>
      ) : null}

      <aside className="left">
        <div className="panel-head">Scenes <small>drag to reorder</small></div>
        <SceneList
          spec={spec}
          selected={selected}
          onSelect={(id) => {
            setSelected(id);
            const at = startOf(spec, id);
            if (at !== null) setTMs(at);
          }}
          onReorder={(order) => onTool('studio_scenes_order', { order })}
          onPark={(id, parked) => onTool('studio_scene_park', { scene: id, parked })}
        />
      </aside>

      <main>
        <Stage spec={spec} tMs={tMs} onReady={onStageReady} />
        <div className="transport">
          <button type="button" onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Play'}</button>
          <button type="button" onClick={() => { setPlaying(false); setTMs(0); }}>Start</button>
          <span className="clock muted">{clock(tMs)} / {clock(total)}</span>
          {blocked && playing && !muted ? <span className="pill" data-testid="sound-pill">The browser keeps the sound off until you click: click anywhere</span> : null}
        </div>
        <Timeline spec={spec} tMs={tMs} selected={selected} onSeek={(at, id) => { setTMs(at); setSelected(id); }} />
        <PromptBox hello={hello} run={run} />
      </main>

      <aside className="right">
        <div className="inspector-wrap">
          <div className="panel-head">Inspector</div>
          <Inspector spec={spec} scene={scene} hello={hello} onTool={onTool} />
        </div>
        <ChangeLog log={log} run={run} />
      </aside>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.bad ? ' bad' : ''}`}>{t.text}</div>
        ))}
      </div>
    </div>
  );
}
