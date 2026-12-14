import { useEffect, useState } from 'react';
import type { Artifact, CameraKey, FilmSpec, Layer, Scene } from '@masia-media-lab/spec';
import type { EngineSchema, Hello, ParamSchema } from './api';
import { artifactUsersOf, basenameOf, bytesText, isPictureSrc, mediaUrl, newCameraKey, paramValueOf } from './model';

export type RunTool = (name: string, args: Record<string, unknown>) => void;

const BLENDS = ['normal', 'screen', 'multiply'] as const;
const FITS = ['cover', 'contain'] as const;
const EASES = ['linear', 'inOutSine', 'outCubic'] as const;
const ARTIFACT_KINDS = ['model', 'texture', 'sprite-pack', 'image', 'video', 'audio', 'data', 'engine'] as const;
const LAYER_KINDS = ['image', 'video', 'text', 'procedural'] as const;

// ── fields: each keeps what is typed until Enter or leaving the field, then hands one value on ───────────────────
// `label` is what the field shows; `name` is its accessible name (the schema key), the label when not given.
interface NumProps {
  label: string;
  name?: string;
  value: number | undefined;
  onCommit: (v: number) => void;
  unit?: string;
  integer?: boolean;
  min?: number;
  max?: number;
}

function NumberField({ label, name = label, value, onCommit, unit, integer, min, max }: NumProps): React.ReactElement {
  const shown = value === undefined ? '' : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = (): void => {
    const n = Number(text);
    if (text.trim() !== '' && Number.isFinite(n) && n !== value) onCommit(integer ? Math.round(n) : n);
    else setText(shown);
  };
  const range = min !== undefined || max !== undefined ? `${min ?? '…'} to ${max ?? '…'}${unit ? ` ${unit}` : ''}` : undefined;
  return (
    <label className="field" title={range}>
      <span>{label}</span>
      <input value={text} inputMode={integer ? 'numeric' : 'decimal'} aria-label={name} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      {unit ? <em>{unit}</em> : null}
    </label>
  );
}

function TextField({ label, name = label, value, onCommit, allowEmpty, wide = true }: { label: string; name?: string; value: string; onCommit: (v: string) => void; allowEmpty?: boolean; wide?: boolean }): React.ReactElement {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = (): void => (text !== value && (allowEmpty || text.trim() !== '') ? onCommit(text) : setText(value));
  return (
    <label className={`field${wide ? ' wide' : ''}`}>
      <span>{label}</span>
      <input value={text} aria-label={name} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </label>
  );
}

function SelectField({ label, name = label, value, options, onCommit, empty }: { label: string; name?: string; value: string; options: readonly string[]; onCommit: (v: string) => void; empty?: string }): React.ReactElement {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} aria-label={name} onChange={(e) => e.target.value !== value && onCommit(e.target.value)}>
        {empty !== undefined ? <option value="">{empty}</option> : null}
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    </label>
  );
}

function CheckField({ label, name = label, value, onCommit }: { label: string; name?: string; value: boolean; onCommit: (v: boolean) => void }): React.ReactElement {
  return (
    <label className="field check">
      <span>{label}</span>
      <input type="checkbox" checked={value} aria-label={name} onChange={(e) => onCommit(e.target.checked)} />
    </label>
  );
}

/** A delete that asks once: the first press arms it for three seconds. */
function RemoveButton({ label, onConfirm }: { label: string; onConfirm: () => void }): React.ReactElement {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button type="button" className={`mini${armed ? ' danger' : ''}`} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      {armed ? `really ${label}?` : label}
    </button>
  );
}

// ── one layer ─────────────────────────────────────────────────────────────────────────────────────────────────
function layerLabel(layer: Layer): string {
  if (layer.kind === 'procedural') return layer.generator ?? 'procedural';
  if (layer.kind === 'text') return `text: ${Object.values(layer.text?.value ?? {})[0] ?? ''}`;
  return basenameOf(layer.src);
}

/** A param's value as the reset button names it. */
const shownValue = (v: unknown): string => (typeof v === 'string' ? (v === '' ? '(empty)' : v) : JSON.stringify(v));

/** Whether a layer sets a param to something other than the engine's film value. */
const changedParam = (layer: Layer, name: string, schema: ParamSchema): boolean => {
  const explicit = layer.params?.[name];
  return explicit !== undefined && explicit !== schema.default;
};

function ParamField({ name, schema, layer, scene, onSet }: { name: string; schema: ParamSchema; layer: Layer; scene: Scene; onSet: (v: number | string | boolean | null) => void }): React.ReactElement {
  const explicit = layer.params?.[name];
  const value = paramValueOf(explicit, schema);
  const label = schema.title ?? name;
  const changed = changedParam(layer, name, schema);
  // the field's accessible name stays the param's key (`open`, `charge`): the page test and the harness find fields by it
  let field: React.ReactElement;
  if (schema.artifact !== undefined) {
    const kinds = schema.artifact === true ? null : schema.artifact;
    const options = (scene.artifacts ?? []).filter((a) => !kinds || kinds.includes(a.kind)).map((a) => a.id);
    const current = typeof value === 'string' ? value : '';
    if (current !== '' && !options.includes(current)) options.push(current);
    field = <SelectField label={label} name={name} value={current} options={options} empty="(none)" onCommit={(v) => onSet(v)} />;
  } else if (schema.enum) {
    field = <SelectField label={label} name={name} value={String(value ?? '')} options={schema.enum.map(String)} onCommit={(v) => onSet(v)} />;
  } else if (schema.type === 'boolean' || typeof value === 'boolean') {
    field = <CheckField label={label} name={name} value={value === true} onCommit={(v) => onSet(v)} />;
  } else if (schema.type === 'number' || schema.type === 'integer' || typeof value === 'number') {
    field = <NumberField label={label} name={name} {...(schema.unit ? { unit: schema.unit } : {})} value={typeof value === 'number' ? value : undefined} integer={schema.type === 'integer'} {...(schema.minimum !== undefined ? { min: schema.minimum } : {})} {...(schema.maximum !== undefined ? { max: schema.maximum } : {})} onCommit={(v) => onSet(v)} />;
  } else {
    field = <TextField label={label} name={name} value={typeof value === 'string' ? value : ''} allowEmpty wide={false} onCommit={(v) => onSet(v)} />;
  }
  return (
    <div className={`param${changed ? ' is-changed' : ' is-default'}`} title={schema.description}>
      {field}
      {explicit !== undefined ? (
        <button type="button" className="mini reset" title={`Reset to film value (${shownValue(schema.default)})`} aria-label={`Reset ${name} to film value`} onClick={() => onSet(null)}>
          ↺
        </button>
      ) : null}
    </div>
  );
}

/** The params in the engine's groups, in the order the schema lists them; params without a group go last, under «Other». */
function paramGroups(names: readonly string[], props: Record<string, ParamSchema> | undefined): { group: string; names: string[] }[] {
  const out = new Map<string, string[]>();
  for (const name of names) {
    const group = props?.[name]?.group ?? '';
    out.set(group, [...(out.get(group) ?? []), name]);
  }
  const ungrouped = out.get('');
  out.delete('');
  if (ungrouped) out.set(out.size === 0 ? '' : 'Other', ungrouped);
  return [...out].map(([group, n]) => ({ group, names: n }));
}

function ParamFields({ scene, layer, engine, onTool }: { scene: Scene; layer: Layer; engine: EngineSchema | undefined; onTool: RunTool }): React.ReactElement {
  const set = (name: string) => (v: number | string | boolean | null) => onTool('studio_engine_params_set', { scene: scene.id, layer: layer.id, params: { [name]: v } });
  const [newName, setNewName] = useState('');
  const [newValue, setNewValue] = useState('');
  const props = engine?.properties;
  const names = props ? Object.keys(props) : Object.keys(layer.params ?? {});
  const groups = paramGroups(names, props);
  const fieldsOf = (list: readonly string[]): React.ReactElement => (
    <div className="fields">
      {list.map((name) => (
        <ParamField key={name} name={name} schema={props?.[name] ?? {}} layer={layer} scene={scene} onSet={set(name)} />
      ))}
    </div>
  );
  return (
    <div className="params">
      <div className="sub">
        params of <code>{layer.generator}</code>
        {props ? null : <span className="note"> · no params schema loaded for this engine: values go in unchecked</span>}
      </div>
      {groups.length === 1 && groups[0]!.group === ''
        ? fieldsOf(groups[0]!.names)
        : groups.map(({ group, names: list }) => {
            const changed = list.filter((name) => changedParam(layer, name, props?.[name] ?? {})).length;
            return (
              // a group holding a changed param opens first; the rest open on demand
              <details key={group} className="param-group" open={changed > 0}>
                <summary>
                  {group} <small>{list.length}{changed > 0 ? ` · ${changed} changed` : ''}</small>
                </summary>
                {fieldsOf(list)}
              </details>
            );
          })}
      {props ? null : (
        <form
          className="fields add-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim() === '') return;
            const n = Number(newValue);
            const v = newValue === 'true' ? true : newValue === 'false' ? false : newValue.trim() !== '' && Number.isFinite(n) ? n : newValue;
            set(newName.trim())(v);
            setNewName('');
            setNewValue('');
          }}
        >
          <label className="field"><span>name</span><input value={newName} aria-label="param name" onChange={(e) => setNewName(e.target.value)} /></label>
          <label className="field"><span>value</span><input value={newValue} aria-label="param value" onChange={(e) => setNewValue(e.target.value)} /></label>
          <button type="submit" className="mini">set param</button>
        </form>
      )}
    </div>
  );
}

function LayerEditor({ spec, scene, layer, engine, onTool }: { spec: FilmSpec; scene: Scene; layer: Layer; engine: EngineSchema | undefined; onTool: RunTool }): React.ReactElement {
  const set = (field: string) => (v: unknown) => onTool('studio_layer_set', { scene: scene.id, layer: layer.id, [field]: v });
  const langs = [...new Set([...spec.languages, ...Object.keys(layer.text?.value ?? {})])];
  return (
    <div className="layer-body">
      <div className="fields">
        <NumberField label="start" unit="ms" integer value={layer.startMs} onCommit={set('startMs')} />
        <NumberField label="end" unit="ms" integer value={layer.endMs} onCommit={set('endMs')} />
        <NumberField label="z" value={layer.z} onCommit={set('z')} />
        <NumberField label="opacity" value={layer.opacity} min={0} max={1} onCommit={set('opacity')} />
        <SelectField label="blend" value={layer.blend ?? 'normal'} options={BLENDS} onCommit={set('blend')} />
        {layer.kind === 'image' || layer.kind === 'video' ? <SelectField label="fit" value={layer.fit ?? 'cover'} options={FITS} onCommit={set('fit')} /> : null}
        {layer.kind === 'video' ? (
          <>
            <NumberField label="rate" unit="x" value={layer.video?.rate} onCommit={set('rate')} />
            <NumberField label="inMs" unit="ms" integer value={layer.video?.inMs ?? 0} onCommit={set('inMs')} />
          </>
        ) : null}
        {layer.kind === 'text' ? (
          <>
            {langs.map((lang) => (
              <TextField key={lang} label={`text ${lang}`} value={layer.text?.value[lang] ?? ''} onCommit={(v) => set('text')({ [lang]: v })} />
            ))}
            <SelectField label="style" value={layer.text?.style ?? 'caption'} options={['title', 'caption']} onCommit={set('style')} />
          </>
        ) : null}
      </div>
      {layer.kind === 'procedural' ? <ParamFields scene={scene} layer={layer} engine={engine} onTool={onTool} /> : null}
      <div className="row-actions">
        {layer.kind === 'image' || layer.kind === 'video' ? (
          <button type="button" className="mini" onClick={() => onTool('studio_frame_shelve', { scene: scene.id, layer: layer.id })}>shelve</button>
        ) : null}
        <RemoveButton label="remove layer" onConfirm={() => onTool('studio_layer_remove', { scene: scene.id, layer: layer.id })} />
      </div>
    </div>
  );
}

function AddLayer({ spec, scene, hello, onTool }: { spec: FilmSpec; scene: Scene; hello: Hello | null; onTool: RunTool }): React.ReactElement {
  const generators = hello?.generators ?? [];
  const [kind, setKind] = useState<(typeof LAYER_KINDS)[number]>('procedural');
  const [generator, setGenerator] = useState(generators[0] ?? 'gradient');
  const [src, setSrc] = useState('');
  const [text, setText] = useState('');
  const pictures = (scene.artifacts ?? []).filter((a) => (kind === 'video' ? a.kind === 'video' : a.kind === 'image' || a.kind === 'texture'));
  const ready = kind === 'procedural' ? generator !== '' : kind === 'text' ? text.trim() !== '' : src.trim() !== '';
  return (
    <form
      className="fields add-row"
      data-testid="add-layer"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        const args: Record<string, unknown> = { scene: scene.id, kind };
        if (kind === 'procedural') args['generator'] = generator;
        if (kind === 'image' || kind === 'video') args['src'] = src.trim();
        if (kind === 'text') args['text'] = { [spec.languages[0] ?? 'en']: text };
        onTool('studio_layer_add', args);
        setSrc('');
        setText('');
      }}
    >
      <SelectField label="kind" value={kind} options={LAYER_KINDS} onCommit={(v) => setKind(v as (typeof LAYER_KINDS)[number])} />
      {kind === 'procedural' ? <SelectField label="engine" value={generator} options={generators} onCommit={setGenerator} /> : null}
      {kind === 'image' || kind === 'video' ? (
        <label className="field wide">
          <span>src</span>
          <input value={src} list={`pictures-${scene.id}`} placeholder="path, URL or artifact id" aria-label="layer src" onChange={(e) => setSrc(e.target.value)} />
          <datalist id={`pictures-${scene.id}`}>{pictures.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</datalist>
        </label>
      ) : null}
      {kind === 'text' ? (
        <label className="field wide"><span>text</span><input value={text} aria-label="layer text" onChange={(e) => setText(e.target.value)} /></label>
      ) : null}
      <button type="submit" className="mini" disabled={!ready}>add layer</button>
    </form>
  );
}

// ── camera, narration, artifacts ──────────────────────────────────────────────────────────────────────────────
function CameraTable({ scene, onTool }: { scene: Scene; onTool: RunTool }): React.ReactElement {
  const keys = scene.camera.keys;
  const set = (k: CameraKey, field: keyof CameraKey) => (v: unknown) => onTool('studio_camera_keys_set', { scene: scene.id, set: [{ tMs: k.tMs, to: { [field]: v } }] });
  return (
    <div className="camera" data-testid="camera-keys">
      {keys.map((k) => (
        <div key={k.tMs} className="key-row">
          <NumberField label="t" unit="ms" integer value={k.tMs} onCommit={set(k, 'tMs')} />
          <NumberField label="x" value={k.x} onCommit={set(k, 'x')} />
          <NumberField label="y" value={k.y} onCommit={set(k, 'y')} />
          <NumberField label="zoom" value={k.zoom} onCommit={set(k, 'zoom')} />
          <NumberField label="rot" unit="°" value={k.rotDeg ?? 0} onCommit={set(k, 'rotDeg')} />
          <SelectField label="ease" value={k.ease ?? 'linear'} options={EASES} onCommit={set(k, 'ease')} />
          <button type="button" className="mini" onClick={() => onTool('studio_camera_keys_set', { scene: scene.id, remove: [k.tMs] })}>remove key</button>
        </div>
      ))}
      {keys.length === 0 ? <p className="muted">static camera</p> : null}
      <button type="button" className="mini" onClick={() => onTool('studio_camera_keys_set', { scene: scene.id, add: [newCameraKey(scene)] })}>add key</button>
    </div>
  );
}

function Narration({ spec, scene, onTool }: { spec: FilmSpec; scene: Scene; onTool: RunTool }): React.ReactElement {
  return (
    <div className="sentences">
      {scene.sentences.map((s) => {
        const set = (args: Record<string, unknown>): void => onTool('studio_sentence_set', { scene: scene.id, sentence: s.id, ...args });
        const langs = [...new Set([...spec.languages, ...Object.keys(s.text)])];
        return (
          <div key={s.id} className="sentence">
            <code>{s.id}</code>
            <div className="fields">
              {langs.map((lang) => (
                <TextField key={lang} label={lang} value={s.text[lang] ?? ''} onCommit={(v) => set({ text: { [lang]: v } })} />
              ))}
              <NumberField label="start" unit="ms" integer value={s.startMs} onCommit={(startMs) => set({ startMs })} />
              <NumberField label="end" unit="ms" integer value={s.endMs} onCommit={(endMs) => set({ endMs })} />
            </div>
          </div>
        );
      })}
      {scene.sentences.length === 0 ? <p className="muted">silent scene</p> : null}
    </div>
  );
}

function ArtifactsPanel({ scene, engines, onTool }: { scene: Scene; engines: Record<string, EngineSchema>; onTool: RunTool }): React.ReactElement {
  const list = scene.artifacts ?? [];
  const [kind, setKind] = useState<Artifact['kind']>('image');
  const [title, setTitle] = useState('');
  const [src, setSrc] = useState('');
  const ready = title.trim() !== '' && src.trim() !== '';
  return (
    <div className="artifacts" data-testid="artifacts">
      {list.map((a) => {
        const users = artifactUsersOf(scene, a.id, engines);
        return (
          <div key={a.id} className="artifact">
            {isPictureSrc(a) ? <img src={mediaUrl(a.src)} alt={a.title} loading="lazy" /> : <span className="thumb">{a.kind}</span>}
            <div className="what">
              <div><code>{a.id}</code> {a.title}</div>
              <div className="muted">{a.kind}{a.bytes !== undefined ? ` · ${bytesText(a.bytes)}` : ''} · {users.length === 0 ? 'unused' : `used by ${users.join(', ')}`}</div>
              <div className="muted src">{a.src}</div>
            </div>
            <RemoveButton label="detach" onConfirm={() => onTool('studio_artifact_detach', { scene: scene.id, artifact: a.id })} />
          </div>
        );
      })}
      {list.length === 0 ? <p className="muted">no artifacts</p> : null}
      <form
        className="fields add-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          onTool('studio_artifact_attach', { scene: scene.id, kind, title: title.trim(), src: src.trim() });
          setTitle('');
          setSrc('');
        }}
      >
        <SelectField label="kind" value={kind} options={ARTIFACT_KINDS} onCommit={(v) => setKind(v as Artifact['kind'])} />
        <label className="field wide"><span>title</span><input value={title} aria-label="artifact title" onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="field wide"><span>src</span><input value={src} placeholder="path next to the film, or URL" aria-label="artifact src" onChange={(e) => setSrc(e.target.value)} /></label>
        <button type="submit" className="mini" disabled={!ready}>attach</button>
      </form>
    </div>
  );
}

// ── the inspector ─────────────────────────────────────────────────────────────────────────────────────────────
export function Inspector({ spec, scene, hello, onTool }: { spec: FilmSpec; scene: Scene | undefined; hello: Hello | null; onTool: RunTool }): React.ReactElement {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  if (!scene) return <p className="muted pad">Select a scene.</p>;
  const sceneArg = { scene: scene.id };
  const engines = hello?.engines ?? {};
  const toggle = (id: string): void => setOpen((o) => {
    const next = new Set(o);
    const key = `${scene.id}/${id}`;
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

  return (
    <div className="inspector" data-testid="inspector">
      <h3>
        {scene.id} <small>{scene.parked ? 'parked' : 'played'}</small>
      </h3>
      <div className="fields">
        <TextField label="title" value={scene.title} onCommit={(title) => onTool('studio_scene_set', { ...sceneArg, title })} />
        <NumberField label="durMs" unit="ms" integer value={scene.durMs} onCommit={(durMs) => onTool('studio_scene_set', { ...sceneArg, durMs })} />
        <NumberField label="pauseMs" unit="ms" integer value={scene.pauseMs} onCommit={(pauseMs) => onTool('studio_scene_set', { ...sceneArg, pauseMs })} />
      </div>

      <h4>Masia</h4>
      {scene.masia ? (
        <div className="fields">
          <NumberField label="startMs" unit="ms" integer value={scene.masia.startMs} onCommit={(startMs) => onTool('studio_masia_span', { ...sceneArg, startMs, endMs: scene.masia?.endMs })} />
          <NumberField label="endMs" unit="ms" integer value={scene.masia.endMs} onCommit={(endMs) => onTool('studio_masia_span', { ...sceneArg, startMs: scene.masia?.startMs, endMs })} />
        </div>
      ) : (
        <button type="button" className="mini" onClick={() => onTool('studio_masia_attach', sceneArg)}>attach to this scene</button>
      )}

      <h4>Layers <small>bottom to top</small></h4>
      <ul className="layers">
        {scene.layers.map((layer) => {
          const expanded = open.has(`${scene.id}/${layer.id}`);
          return (
            <li key={layer.id} className={expanded ? 'open' : ''} data-testid={`layer-${layer.id}`}>
              <button type="button" className="layer-head" aria-expanded={expanded} onClick={() => toggle(layer.id)}>
                <span className="caret">{expanded ? '▾' : '▸'}</span>
                <code>{layer.id}</code>
                <span className="label">{layerLabel(layer)}</span>
                <span className="muted">{layer.startMs}–{layer.endMs} · z {layer.z} · {layer.opacity}</span>
              </button>
              {expanded ? <LayerEditor spec={spec} scene={scene} layer={layer} engine={layer.generator ? engines[layer.generator] : undefined} onTool={onTool} /> : null}
            </li>
          );
        })}
        {scene.layers.length === 0 ? <li className="muted">no layers</li> : null}
      </ul>
      <AddLayer spec={spec} scene={scene} hello={hello} onTool={onTool} />

      <h4>Artifacts <small>the files this scene is made of</small></h4>
      <ArtifactsPanel scene={scene} engines={engines} onTool={onTool} />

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
      <Narration spec={spec} scene={scene} onTool={onTool} />

      <h4>Camera <small>{scene.camera.keys.length} keys</small></h4>
      <CameraTable scene={scene} onTool={onTool} />
    </div>
  );
}
