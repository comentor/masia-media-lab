import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callStudioTool, resetDemo, useEditorState, useToasts } from './api';
import { ChangeLog } from './ChangeLog';
import { Inspector } from './Inspector';
import { totalDurationMs, startOf } from './model';
import { PromptBox } from './PromptBox';
import { SceneList } from './SceneList';
import { Stage } from './Stage';
import { Timeline } from './Timeline';

export function App(): React.ReactElement {
  const { connected, spec, log, hello, run } = useEditorState();
  const { toasts, push } = useToasts();
  const [selected, setSelected] = useState<string | null>(null);
  const [tMs, setTMs] = useState(0);
  const [playing, setPlaying] = useState(false);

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

  /** An edit made on the page: the same tool the model and the MCP client use, quoting the version this page last saw. */
  const onTool = useCallback(
    (name: string, args: Record<string, unknown>) => {
      void callStudioTool(name, { ...args, expectedDraftVersion: version.current }).then((r) => push(r.message, !r.success));
    },
    [push],
  );

  const scene = useMemo(() => spec?.scenes.find((s) => s.id === selected), [spec, selected]);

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
        <span className="muted">{hello?.file} · draft v{spec.draft.version}</span>
        <span className={`dot ${connected ? 'on' : 'off'}`} title={connected ? 'live: watching the film file' : 'disconnected'} />
        <button type="button" className="mini" onClick={() => void resetDemo().then(() => push('Demo film restored, change log emptied.', false))}>reset demo</button>
      </header>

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
        <Stage spec={spec} tMs={tMs} />
        <div className="transport">
          <button type="button" onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Play'}</button>
          <button type="button" onClick={() => { setPlaying(false); setTMs(0); }}>Start</button>
        </div>
        <Timeline spec={spec} tMs={tMs} selected={selected} onSeek={(at, id) => { setTMs(at); setSelected(id); }} />
        <PromptBox hello={hello} run={run} />
      </main>

      <aside className="right">
        <div className="inspector-wrap">
          <div className="panel-head">Inspector</div>
          <Inspector spec={spec} scene={scene} onTool={onTool} />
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
