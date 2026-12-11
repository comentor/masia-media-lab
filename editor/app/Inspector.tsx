import { useState } from 'react';
import type { FilmSpec, Scene } from '@masia-media-lab/spec';
import { basenameOf, pickLang } from './model';

export type RunTool = (name: string, args: Record<string, unknown>) => void;

function NumberField({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }): React.ReactElement {
  const [text, setText] = useState(String(value));
  const commit = (): void => {
    const n = Number(text);
    if (Number.isFinite(n) && n !== value) onCommit(Math.round(n));
    else setText(String(value));
  };
  return (
    <label className="field">
      <span>{label}</span>
      <input value={text} inputMode="numeric" onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      <em>ms</em>
    </label>
  );
}

function TextField({ label, value, onCommit }: { label: string; value: string; onCommit: (v: string) => void }): React.ReactElement {
  const [text, setText] = useState(value);
  const commit = (): void => (text !== value && text.trim() !== '' ? onCommit(text) : setText(value));
  return (
    <label className="field wide">
      <span>{label}</span>
      <input value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </label>
  );
}

export function Inspector({ spec, scene, onTool }: { spec: FilmSpec; scene: Scene | undefined; onTool: RunTool }): React.ReactElement {
  if (!scene) return <p className="muted pad">Select a scene.</p>;
  const sceneArg = { scene: scene.id };
  // Re-key the fields on every value that can change from outside (an MCP client, the prompt box) so they never show stale text.
  const fieldKey = `${scene.id}:${spec.draft.version}`;

  return (
    <div className="inspector" data-testid="inspector">
      <h3>
        {scene.id} <small>{scene.parked ? 'parked' : 'played'}</small>
      </h3>
      <div className="fields" key={fieldKey}>
        <TextField label="title" value={scene.title} onCommit={(title) => onTool('studio_scene_set', { ...sceneArg, title })} />
        <NumberField label="durMs" value={scene.durMs} onCommit={(durMs) => onTool('studio_scene_set', { ...sceneArg, durMs })} />
        <NumberField label="pauseMs" value={scene.pauseMs} onCommit={(pauseMs) => onTool('studio_scene_set', { ...sceneArg, pauseMs })} />
      </div>

      <h4>Masia</h4>
      {scene.masia ? (
        <div className="fields" key={`m:${fieldKey}`}>
          <NumberField label="startMs" value={scene.masia.startMs} onCommit={(startMs) => onTool('studio_masia_span', { ...sceneArg, startMs, endMs: scene.masia?.endMs })} />
          <NumberField label="endMs" value={scene.masia.endMs} onCommit={(endMs) => onTool('studio_masia_span', { ...sceneArg, startMs: scene.masia?.startMs, endMs })} />
        </div>
      ) : (
        <button type="button" className="mini" onClick={() => onTool('studio_masia_attach', sceneArg)}>attach to this scene</button>
      )}

      <h4>Layers <small>bottom to top</small></h4>
      <ul className="rows">
        {scene.layers.map((layer) => (
          <li key={layer.id}>
            <code>{layer.id}</code>
            <span>{layer.kind === 'procedural' ? layer.generator : layer.kind === 'text' ? 'text' : basenameOf(layer.src)}</span>
            <span className="muted">{layer.startMs}–{layer.endMs} · z {layer.z}</span>
            {layer.kind === 'image' || layer.kind === 'video' ? (
              <button type="button" className="mini" onClick={() => onTool('studio_frame_shelve', { ...sceneArg, layer: layer.id })}>shelve</button>
            ) : null}
          </li>
        ))}
        {scene.layers.length === 0 ? <li className="muted">no layers</li> : null}
      </ul>

      <h4>Shelf <small>off the timeline, kept with the scene</small></h4>
      <ul className="rows">
        {scene.shelf.map((ref) => (
          <li key={ref.id}>
            <code>{ref.id}</code>
            <span>{basenameOf(ref.src)}</span>
            <button type="button" className="mini" onClick={() => onTool('studio_frame_restore', { ...sceneArg, layer: ref.id })}>restore</button>
          </li>
        ))}
        {scene.shelf.length === 0 ? <li className="muted">empty</li> : null}
      </ul>

      <h4>Narration <small>{spec.languages.join(', ')}</small></h4>
      <ul className="rows">
        {scene.sentences.map((s) => (
          <li key={s.id}>
            <code>{s.id}</code>
            <span>{pickLang(s.text, spec.languages)}</span>
            <span className="muted">{s.startMs}–{s.endMs}</span>
          </li>
        ))}
        {scene.sentences.length === 0 ? <li className="muted">silent scene</li> : null}
      </ul>

      <h4>Camera <small>{scene.camera.keys.length} keys</small></h4>
      <ul className="rows">
        {scene.camera.keys.map((k) => (
          <li key={k.tMs}>
            <code>{k.tMs}</code>
            <span>zoom {k.zoom} · x {k.x} · y {k.y}</span>
            <span className="muted">{k.ease ?? 'linear'}</span>
          </li>
        ))}
        {scene.camera.keys.length === 0 ? <li className="muted">static</li> : null}
      </ul>
    </div>
  );
}
