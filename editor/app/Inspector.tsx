/**
 * The inspector: the selected scene's header (title, length, pause, transition) and five tabs — Layers (the stack, then the selected
 * layer's fields and its engine's params), Artifacts, Neural, Camera and Narration. Every edit goes through `onTool`, the same tools
 * the prompt and an MCP client use; a field whose edit is refused says why under itself and keeps what was typed.
 */
import { useEffect, useState } from 'react';
import type { Artifact, CameraKey, FilmSpec, Layer, Scene } from '@masia-media-lab/spec';
import type { EngineSchema, Hello, ParamSchema, ToolAnswer } from './api';
import { NumInput, RemoveButton, Row, Seg, SelectInput, TextInput } from './fields';
import { Icon, kindIcon } from './icons';
import { Menu } from './Menu';
import { artifactUsersOf, basenameOf, bytesText, cameraKeyAt, isPictureSrc, langName, layerWhat, mediaUrl, newCameraKey, paramValueOf, secText, topFirst } from './model';

export type RunTool = (name: string, args: Record<string, unknown>, opts?: { quiet?: boolean }) => Promise<ToolAnswer>;
export type InspectorTab = 'layers' | 'artifacts' | 'neural' | 'camera' | 'narration';

const BLENDS = ['normal', 'screen', 'multiply'] as const;
const FITS = ['cover', 'contain'] as const;
const EASES = ['linear', 'inOutSine', 'outCubic'] as const;
const TRANSITIONS = ['cut', 'crossfade', 'dip'] as const;
const ARTIFACT_KINDS = ['model', 'texture', 'sprite-pack', 'image', 'video', 'audio', 'data', 'engine'] as const;
const LAYER_KINDS = ['procedural', 'image', 'video', 'text'] as const;
const LAYER_KIND_LABELS: Record<string, string> = { procedural: 'Engine', image: 'Picture', video: 'Video', text: 'Text' };

/** A param's value as the reset button names it. */
const shownValue = (v: unknown): string => (v === undefined ? 'none' : typeof v === 'string' ? (v === '' ? '(empty)' : v) : JSON.stringify(v));

/** Whether a layer sets a param to something other than the engine's film value. */
const changedParam = (layer: Layer, name: string, schema: ParamSchema): boolean => {
  const explicit = layer.params?.[name];
  return explicit !== undefined && explicit !== schema.default;
};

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

/** An edit's answer, kept by the field that made it until the next edit: null while fine, the tool's words when refused. */
function useAnswer(): [string | null, (p: Promise<ToolAnswer>) => void, () => void] {
  const [refused, setRefused] = useState<string | null>(null);
  return [refused, (p) => void p.then((a) => setRefused(a.success ? null : a.message)), () => setRefused(null)];
}

// ── one engine param ──────────────────────────────────────────────────────────────────────────────────────────────
type ParamValue = number | string | boolean | null;

function ParamField({ name, schema, layer, scene, onSet, onFocus }: { name: string; schema: ParamSchema; layer: Layer; scene: Scene; onSet: (v: ParamValue) => Promise<ToolAnswer>; onFocus: () => void }): React.ReactElement {
  const explicit = layer.params?.[name];
  const value = paramValueOf(explicit, schema);
  const [refused, answer, clear] = useAnswer();
  const [reset, setReset] = useState(0);
  const set = (v: ParamValue): void => answer(onSet(v));
  const bad = refused !== null;

  let control: (id: string) => React.ReactNode;
  if (schema.artifact !== undefined) {
    const kinds = schema.artifact === true ? null : schema.artifact;
    const options = (scene.artifacts ?? []).filter((a) => !kinds || kinds.includes(a.kind)).map((a) => a.id);
    const current = typeof value === 'string' ? value : '';
    if (current !== '' && !options.includes(current)) options.push(current);
    control = (id) => <SelectInput id={id} name={name} value={current} options={options} empty="(none)" bad={bad} onCommit={set} />;
  } else if (schema.enum && schema.enum.length <= 3) {
    control = () => <Seg name={name} value={String(value ?? '')} options={schema.enum!.map(String)} onCommit={set} />;
  } else if (schema.enum) {
    control = (id) => <SelectInput id={id} name={name} value={String(value ?? '')} options={schema.enum!.map(String)} bad={bad} onCommit={set} />;
  } else if (schema.type === 'boolean' || typeof value === 'boolean') {
    control = () => <Seg name={name} value={value === true ? 'on' : 'off'} options={['off', 'on']} labels={{ off: 'Off', on: 'On' }} onCommit={(v) => set(v === 'on')} />;
  } else if (schema.type === 'number' || schema.type === 'integer' || typeof value === 'number') {
    const unitFill = schema.minimum === 0 && schema.maximum === 1;
    control = (id) => (
      <NumInput key={reset} id={id} name={name} unit={schema.unit} value={typeof value === 'number' ? value : undefined} integer={schema.type === 'integer'} min={schema.minimum} max={schema.maximum} fill={unitFill} bad={bad} onCommit={set} />
    );
  } else {
    control = (id) => <TextInput key={reset} id={id} name={name} value={typeof value === 'string' ? value : ''} allowEmpty bad={bad} onCommit={set} />;
  }

  return (
    <Row
      label={schema.title ?? name}
      title={name}
      mod={changedParam(layer, name, schema)}
      onFocus={onFocus}
      control={control}
      reset={
        explicit !== undefined ? (
          <button type="button" className="pf-r" title={`Reset to film value (${shownValue(schema.default)})`} aria-label={`Reset ${name} to film value`} onClick={() => set(null)}>
            <Icon name="reset" />
          </button>
        ) : null
      }
      msg={
        bad ? (
          <span className="pf-msg" role="alert">
            <span>
              {refused} The film still has {shownValue(value)}.
            </span>
            <button
              type="button"
              className="link"
              onClick={() => {
                clear();
                setReset((n) => n + 1);
              }}
            >
              Revert
            </button>
          </span>
        ) : null
      }
    />
  );
}

/** What the focused param is, under the panel: its title and key, its range and unit, the film value and the engine's words. */
function ParamDoc({ name, schema }: { name: string; schema: ParamSchema }): React.ReactElement {
  const range = schema.minimum !== undefined || schema.maximum !== undefined ? `${schema.minimum ?? '…'} to ${schema.maximum ?? '…'}${schema.unit ? ` ${schema.unit}` : ''}` : schema.enum ? schema.enum.map(String).join(' · ') : null;
  return (
    <div className="insp-doc" aria-live="polite">
      <b>{schema.title ?? name}</b>
      <span className="mono">{name}</span>
      {range ? <span className="rng">{range} · </span> : null}
      <span className="rng">film value {shownValue(schema.default)}</span>
      {schema.description ? <p>{schema.description}</p> : null}
    </div>
  );
}

function EngineParams({ scene, layer, engine, onTool, onDoc }: { scene: Scene; layer: Layer; engine: EngineSchema | undefined; onTool: RunTool; onDoc: (name: string) => void }): React.ReactElement {
  const set = (name: string) => (v: ParamValue) => onTool('studio_engine_params_set', { scene: scene.id, layer: layer.id, params: { [name]: v } }, { quiet: true });
  const props = engine?.properties;
  const names = props ? Object.keys(props) : Object.keys(layer.params ?? {});
  const groups = paramGroups(names, props);
  const changed = (list: readonly string[]): number => list.filter((n) => changedParam(layer, n, props?.[n] ?? {})).length;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(groups.filter((g) => changed(g.names) > 0).map((g) => g.group)));
  const [newName, setNewName] = useState('');
  const [newValue, setNewValue] = useState('');
  const total = changed(names);

  const fields = (list: readonly string[]): React.ReactElement[] =>
    list.map((name) => <ParamField key={`${layer.id}/${name}`} name={name} schema={props?.[name] ?? {}} layer={layer} scene={scene} onSet={set(name)} onFocus={() => onDoc(name)} />);

  return (
    <>
      <div className="sec-h">
        <h3>Engine · {layer.generator}</h3>
        <span className="sp" />
        <span className="meta">
          {names.length} params{total > 0 ? ` · ${total} changed` : ' · film values'}
        </span>
      </div>
      {props ? null : <p className="note">No params schema for this engine: values go in unchecked.</p>}
      {groups.length === 1 && groups[0]!.group === ''
        ? fields(groups[0]!.names)
        : groups.map(({ group, names: list }) => {
            const isOpen = open.has(group);
            const n = changed(list);
            return (
              <div key={group} className="grp">
                <button
                  type="button"
                  className="grp-h"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setOpen((o) => {
                      const next = new Set(o);
                      if (next.has(group)) next.delete(group);
                      else next.add(group);
                      return next;
                    })
                  }
                >
                  <Icon name="chev" />
                  {group}
                  <span className="meta">
                    {n > 0 ? <span className="dot accent" /> : null}
                    {n > 0 ? `${n} changed` : list.length}
                  </span>
                </button>
                {isOpen ? <div className="grp-b">{fields(list)}</div> : null}
              </div>
            );
          })}
      {props ? null : (
        <form
          className="add-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim() === '') return;
            const n = Number(newValue);
            const v = newValue === 'true' ? true : newValue === 'false' ? false : newValue.trim() !== '' && Number.isFinite(n) ? n : newValue;
            void set(newName.trim())(v);
            setNewName('');
            setNewValue('');
          }}
        >
          <Row label="Name" control={(id) => <span className="fld left"><input id={id} value={newName} aria-label="param name" onChange={(e) => setNewName(e.target.value)} /></span>} />
          <Row label="Value" control={(id) => <span className="fld left"><input id={id} value={newValue} aria-label="param value" onChange={(e) => setNewValue(e.target.value)} /></span>} />
          <div className="acts">
            <button type="submit" className="btn sm">
              Set param
            </button>
          </div>
        </form>
      )}
    </>
  );
}

// ── the selected layer ────────────────────────────────────────────────────────────────────────────────────────────
function LayerDetail({ spec, scene, layer, engine, onTool, onDoc }: { spec: FilmSpec; scene: Scene; layer: Layer; engine: EngineSchema | undefined; onTool: RunTool; onDoc: (name: string | null) => void }): React.ReactElement {
  const [refused, answer] = useAnswer();
  const set = (field: string) => (v: unknown) => answer(onTool('studio_layer_set', { scene: scene.id, layer: layer.id, [field]: v }, { quiet: true }));
  const langs = [...new Set([...spec.languages, ...Object.keys(layer.text?.value ?? {})])];
  const picture = layer.kind === 'image' || layer.kind === 'video';
  return (
    <section data-testid="layer-detail" data-layer={layer.id} aria-label={`Layer ${layer.id}`} onMouseLeave={() => onDoc(null)}>
      <div className="sec-h">
        <h3>{layer.id}</h3>
        <span className="meta">{layerWhat(layer)}</span>
        <span className="sp" />
        {picture ? (
          <button type="button" className="btn sm ghost" title="Take it off the timeline; it stays on the scene's shelf" onClick={() => void onTool('studio_frame_shelve', { scene: scene.id, layer: layer.id })}>
            Shelve
          </button>
        ) : null}
        <RemoveButton label="Remove" onConfirm={() => void onTool('studio_layer_remove', { scene: scene.id, layer: layer.id })} />
      </div>
      <Row
        label="Time"
        control={(id) => (
          <span className="pair">
            <NumInput id={id} name="start" seconds unit="s" value={layer.startMs} onCommit={set('startMs')} />
            <NumInput name="end" seconds unit="s" value={layer.endMs} onCommit={set('endMs')} />
          </span>
        )}
      />
      <Row label="Opacity" mod={layer.opacity !== 1} control={(id) => <NumInput id={id} name="opacity" value={layer.opacity} min={0} max={1} fill onCommit={set('opacity')} />} />
      <Row label="Blend" mod={(layer.blend ?? 'normal') !== 'normal'} control={() => <Seg name="blend" value={layer.blend ?? 'normal'} options={BLENDS} onCommit={set('blend')} />} />
      <Row label="Depth (z)" title="0 moves with the camera; larger is farther" control={(id) => <NumInput id={id} name="z" value={layer.z} onCommit={set('z')} />} />
      {picture ? <Row label="Fit" control={() => <Seg name="fit" value={layer.fit ?? 'cover'} options={FITS} onCommit={set('fit')} />} /> : null}
      {layer.kind === 'video' ? (
        <>
          <Row label="Rate" control={(id) => <NumInput id={id} name="rate" unit="×" value={layer.video?.rate} onCommit={set('rate')} />} />
          <Row label="In point" title="Where in the source the layer starts playing" control={(id) => <NumInput id={id} name="inMs" seconds unit="s" value={layer.video?.inMs ?? 0} onCommit={set('inMs')} />} />
        </>
      ) : null}
      {layer.kind === 'text' ? (
        <>
          {langs.map((lang) => (
            <Row key={lang} wide label={langName(lang)} control={(id) => <TextInput id={id} name={`text ${lang}`} value={layer.text?.value[lang] ?? ''} onCommit={(v) => set('text')({ [lang]: v })} />} />
          ))}
          <Row label="Style" control={() => <Seg name="style" value={layer.text?.style ?? 'caption'} options={['title', 'caption']} onCommit={set('style')} />} />
        </>
      ) : null}
      {refused ? (
        <p className="pf-msg" role="alert">
          <span>{refused}</span>
        </p>
      ) : null}
      {layer.kind === 'procedural' ? (
        <>
          <div className="divider" />
          <EngineParams key={layer.id} scene={scene} layer={layer} engine={engine} onTool={onTool} onDoc={onDoc} />
        </>
      ) : null}
    </section>
  );
}

function AddLayer({ spec, scene, hello, onTool, onDone }: { spec: FilmSpec; scene: Scene; hello: Hello | null; onTool: RunTool; onDone: () => void }): React.ReactElement {
  const generators = hello?.generators ?? [];
  const [kind, setKind] = useState<(typeof LAYER_KINDS)[number]>('procedural');
  const [generator, setGenerator] = useState(generators[0] ?? 'gradient');
  const [src, setSrc] = useState('');
  const [text, setText] = useState('');
  const pictures = (scene.artifacts ?? []).filter((a) => (kind === 'video' ? a.kind === 'video' : a.kind === 'image' || a.kind === 'texture'));
  const ready = kind === 'procedural' ? generator !== '' : kind === 'text' ? text.trim() !== '' : src.trim() !== '';
  return (
    <form
      className="add-form"
      data-testid="add-layer"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        const args: Record<string, unknown> = { scene: scene.id, kind };
        if (kind === 'procedural') args['generator'] = generator;
        if (kind === 'image' || kind === 'video') args['src'] = src.trim();
        if (kind === 'text') args['text'] = { [spec.languages[0] ?? 'en']: text };
        void onTool('studio_layer_add', args).then((a) => a.success && onDone());
        setSrc('');
        setText('');
      }}
    >
      <Row label="Kind" control={() => <Seg name="kind" value={kind} options={LAYER_KINDS} labels={LAYER_KIND_LABELS} onCommit={(v) => setKind(v as (typeof LAYER_KINDS)[number])} />} />
      {kind === 'procedural' ? <Row label="Engine" control={(id) => <SelectInput id={id} name="engine" value={generator} options={generators} onCommit={setGenerator} />} /> : null}
      {kind === 'image' || kind === 'video' ? (
        <Row
          label="Source"
          control={(id) => (
            <span className="fld left">
              <input id={id} value={src} list={`pictures-${scene.id}`} placeholder="path, URL or artifact id" aria-label="layer src" onChange={(e) => setSrc(e.target.value)} />
              <datalist id={`pictures-${scene.id}`}>
                {pictures.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </datalist>
            </span>
          )}
        />
      ) : null}
      {kind === 'text' ? <Row label="Text" control={(id) => <span className="fld left"><input id={id} value={text} aria-label="layer text" onChange={(e) => setText(e.target.value)} /></span>} /> : null}
      <div className="acts">
        <button type="button" className="btn sm ghost" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn sm primary" disabled={!ready}>
          Add layer
        </button>
      </div>
    </form>
  );
}

function LayersTab({ spec, scene, hello, layerId, onPickLayer, onTool }: { spec: FilmSpec; scene: Scene; hello: Hello | null; layerId: string | null; onPickLayer: (id: string) => void; onTool: RunTool }): React.ReactElement {
  const [adding, setAdding] = useState(false);
  const [doc, setDoc] = useState<string | null>(null);
  const engines = hello?.engines ?? {};
  const stack = topFirst(scene.layers);
  const layer = scene.layers.find((l) => l.id === layerId) ?? stack[0];
  const engine = layer?.generator ? engines[layer.generator] : undefined;
  useEffect(() => setDoc(null), [layer?.id]);
  const docSchema = doc && engine?.properties?.[doc];

  return (
    <>
      <div className="insp-body" role="tabpanel" id="insp-layers" aria-labelledby="itab-layers">
        <div className="sec-h">
          <h3>Stack</h3>
          <span className="meta">{scene.layers.length} · top draws last</span>
          <span className="sp" />
          <button type="button" className="btn sm ghost" aria-expanded={adding} onClick={() => setAdding((a) => !a)}>
            <Icon name="plus" small /> Add layer
          </button>
        </div>
        {adding ? <AddLayer spec={spec} scene={scene} hello={hello} onTool={onTool} onDone={() => setAdding(false)} /> : null}
        {stack.length === 0 ? (
          <div className="empty">
            <b>No layers</b>
            <p>This scene draws nothing yet. Add a layer, restore a picture from the shelf, or ask the prompt to build the scene.</p>
          </div>
        ) : (
          <ul className="stack" aria-label="Layers, top first">
            {stack.map((l) => {
              const props = l.generator ? engines[l.generator]?.properties : undefined;
              const changed = props ? Object.keys(props).filter((n) => changedParam(l, n, props[n]!)).length : 0;
              const extras = [l.opacity !== 1 ? `opacity ${l.opacity}` : '', l.blend && l.blend !== 'normal' ? l.blend : ''].filter(Boolean);
              return (
                <li key={l.id} data-testid={`layer-${l.id}`}>
                  <button type="button" className="lyr" aria-current={l.id === layer?.id} onClick={() => onPickLayer(l.id)}>
                    <span className="kind">
                      <Icon name={kindIcon(l.kind)} />
                    </span>
                    <span className="nm">{l.id}</span>
                    <span className="ds">{[layerWhat(l), ...extras].join(' · ')}</span>
                    <span className="ex">{changed > 0 ? <span className="tag accent">{changed} changed</span> : null}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {layer ? (
          <>
            <div className="divider" />
            <LayerDetail key={layer.id} spec={spec} scene={scene} layer={layer} engine={engine} onTool={onTool} onDoc={setDoc} />
          </>
        ) : null}
        {scene.shelf.length > 0 ? (
          <>
            <div className="divider" />
            <div className="sec-h">
              <h3>Shelf</h3>
              <span className="meta">off the timeline, kept with the scene</span>
            </div>
            {scene.shelf.map((ref) => (
              <div key={ref.id} className="shelf-row">
                <Icon name={kindIcon(ref.kind)} />
                <span className="nm" title={ref.src}>
                  {ref.id} · {basenameOf(ref.src)}
                </span>
                <button type="button" className="btn sm ghost" onClick={() => void onTool('studio_frame_restore', { scene: scene.id, layer: ref.id })}>
                  Restore
                </button>
              </div>
            ))}
          </>
        ) : null}
        <div className="divider" />
        <MasiaSection scene={scene} onTool={onTool} />
      </div>
      {layer?.kind === 'procedural' && engine?.properties ? (
        docSchema && doc ? (
          <ParamDoc name={doc} schema={docSchema} />
        ) : (
          <div className="insp-doc">Point at a parameter to read what it does, its range and its film value.</div>
        )
      ) : null}
    </>
  );
}

function MasiaSection({ scene, onTool }: { scene: Scene; onTool: RunTool }): React.ReactElement {
  const span = (startMs: number, endMs: number): void => void onTool('studio_masia_span', { scene: scene.id, startMs, endMs }, { quiet: true });
  return (
    <>
      <div className="sec-h">
        <h3>Masia</h3>
        <span className="meta">{scene.masia ? 'on screen in this scene' : 'not in this scene'}</span>
        <span className="sp" />
        {scene.masia ? null : (
          <button type="button" className="btn sm ghost" onClick={() => void onTool('studio_masia_attach', { scene: scene.id })}>
            Attach
          </button>
        )}
      </div>
      {scene.masia ? (
        <Row
          label="On screen"
          control={(id) => (
            <span className="pair">
              <NumInput id={id} name="masia start" seconds unit="s" value={scene.masia!.startMs} onCommit={(v) => span(v, scene.masia!.endMs)} />
              <NumInput name="masia end" seconds unit="s" value={scene.masia!.endMs} onCommit={(v) => span(scene.masia!.startMs, v)} />
            </span>
          )}
        />
      ) : null}
    </>
  );
}

// ── artifacts ─────────────────────────────────────────────────────────────────────────────────────────────────────
function ArtifactCard({ scene, a, users, missing, onTool }: { scene: Scene; a: Artifact; users: string[]; missing: boolean; onTool: RunTool }): React.ReactElement {
  const [copied, setCopied] = useState(false);
  // the player reports what it could not open; a picture the card itself fails to load is just as missing
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [a.src]);
  const gone = missing || broken;
  return (
    <div className="art">
      <span className={`art-th${gone ? ' miss' : ''}`}>
        {isPictureSrc(a) && !gone ? <img src={mediaUrl(a.src)} alt="" loading="lazy" onError={() => setBroken(true)} /> : <Icon name={gone ? 'alert' : kindIcon(a.kind)} />}
      </span>
      <div style={{ minWidth: 0 }}>
        <div className="art-tt" title={a.src}>
          {a.title}
        </div>
        <div className="art-meta">
          <span className="mono">{a.id}</span>
          <span className="tag">{a.kind}</span>
          {a.bytes !== undefined ? <span>{bytesText(a.bytes)}</span> : null}
          {a.sha256 ? (
            <>
              <span className="mono" title={`sha256 ${a.sha256}`}>
                {a.sha256.slice(0, 8)}
              </span>
              <button
                type="button"
                className="ibtn sm"
                aria-label="Copy sha256"
                title={copied ? 'Copied' : 'Copy sha256'}
                onClick={() => void navigator.clipboard?.writeText(a.sha256!).then(() => setCopied(true), () => undefined)}
              >
                <Icon name={copied ? 'check' : 'copy'} small />
              </button>
            </>
          ) : (
            <span>no hash</span>
          )}
        </div>
        <div className="art-use">
          {users.length > 0 ? (
            <>Used by {users.join(', ')}</>
          ) : (
            <>
              Not used in this scene · <RemoveButton label="Detach" onConfirm={() => void onTool('studio_artifact_detach', { scene: scene.id, artifact: a.id })} />
            </>
          )}
        </div>
        {gone ? (
          <div className="art-state fail">
            <Icon name="alert" />
            <span>Not found: {basenameOf(a.src)} did not load. Check the path next to the film file, or the URL.</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ArtifactsTab({ scene, engines, missing, onTool }: { scene: Scene; engines: Record<string, EngineSchema>; missing: ReadonlySet<string>; onTool: RunTool }): React.ReactElement {
  const list = scene.artifacts ?? [];
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<Artifact['kind']>('image');
  const [title, setTitle] = useState('');
  const [src, setSrc] = useState('');
  const ready = title.trim() !== '' && src.trim() !== '';
  const bytes = list.reduce((n, a) => n + (a.bytes ?? 0), 0);
  return (
    <div className="insp-body" role="tabpanel" id="insp-artifacts" aria-labelledby="itab-artifacts" data-testid="artifacts">
      <div className="sec-h">
        <h3>Artifacts</h3>
        <span className="meta">
          {list.length}
          {bytes > 0 ? ` · ${bytesText(bytes)}` : ''}
        </span>
        <span className="sp" />
        <button type="button" className="btn sm ghost" aria-expanded={adding} onClick={() => setAdding((x) => !x)}>
          <Icon name="plus" small /> Attach
        </button>
      </div>
      {adding ? (
        <form
          className="add-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            void onTool('studio_artifact_attach', { scene: scene.id, kind, title: title.trim(), src: src.trim() }).then((a) => a.success && setAdding(false));
            setTitle('');
            setSrc('');
          }}
        >
          <Row label="Kind" control={(id) => <SelectInput id={id} name="artifact kind" value={kind} options={ARTIFACT_KINDS} onCommit={(v) => setKind(v as Artifact['kind'])} />} />
          <Row label="Title" control={(id) => <span className="fld left"><input id={id} value={title} aria-label="artifact title" onChange={(e) => setTitle(e.target.value)} /></span>} />
          <Row label="Source" control={(id) => <span className="fld left"><input id={id} value={src} placeholder="path next to the film, or URL" aria-label="artifact src" onChange={(e) => setSrc(e.target.value)} /></span>} />
          <div className="acts">
            <button type="button" className="btn sm ghost" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button type="submit" className="btn sm primary" disabled={!ready}>
              Attach
            </button>
          </div>
        </form>
      ) : null}
      {list.map((a) => (
        <ArtifactCard key={a.id} scene={scene} a={a} users={artifactUsersOf(scene, a.id, engines)} missing={missing.has(a.src)} onTool={onTool} />
      ))}
      {list.length === 0 ? (
        <div className="empty">
          <b>No artifacts</b>
          <p>The files a scene is made of — models, textures, control packs — are listed here once attached. A layer names one by its id in a param.</p>
        </div>
      ) : null}
    </div>
  );
}

// ── camera ────────────────────────────────────────────────────────────────────────────────────────────────────────
function CameraCell({ name, value, onCommit, seconds }: { name: string; value: number; onCommit: (v: number) => void; seconds?: boolean }): React.ReactElement {
  const shown = seconds ? String(Number((value / 1000).toFixed(3))) : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  return (
    <input
      className="cell"
      value={text}
      aria-label={name}
      inputMode="decimal"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const n = Number(text);
        if (text.trim() === '' || !Number.isFinite(n)) return setText(shown);
        const out = seconds ? Math.round(n * 1000) : n;
        if (out !== value) onCommit(out);
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

function CameraTab({ scene, localMs, onTool }: { scene: Scene; localMs: number | null; onTool: RunTool }): React.ReactElement {
  const keys = scene.camera.keys;
  const set = (k: CameraKey, field: keyof CameraKey) => (v: unknown) => void onTool('studio_camera_keys_set', { scene: scene.id, set: [{ tMs: k.tMs, to: { [field]: v } }] });
  const atHead = localMs !== null ? cameraKeyAt(scene, localMs) : null;
  const add = atHead ?? (localMs === null ? newCameraKey(scene) : null);
  const addLabel = atHead ? `Key at ${secText(atHead.tMs)} s` : localMs === null ? 'Add key' : 'Key here already';
  const addButton = (
    <button type="button" className="btn sm ghost" disabled={!add} onClick={() => add && void onTool('studio_camera_keys_set', { scene: scene.id, add: [add] })}>
      <Icon name="plus" small /> {addLabel}
    </button>
  );
  return (
    <div className="insp-body" role="tabpanel" id="insp-camera" aria-labelledby="itab-camera" data-testid="camera-keys">
      <div className="sec-h">
        <h3>Camera keys</h3>
        <span className="meta">{keys.length}</span>
        <span className="sp" />
        {addButton}
      </div>
      {keys.length === 0 ? (
        <div className="empty">
          <b>Static camera</b>
          <p>No keys: the frame holds still. Put the playhead where a move should start and add a key there.</p>
        </div>
      ) : (
        <table className="cam">
          <colgroup>
            <col style={{ width: '17%' }} />
            <col />
            <col />
            <col />
            <col />
            <col style={{ width: '24%' }} />
            <col style={{ width: 26 }} />
          </colgroup>
          <thead>
            <tr>
              <th>Time s</th>
              <th>X</th>
              <th>Y</th>
              <th>Zoom</th>
              <th>Roll °</th>
              <th>Ease</th>
              <th>
                <span className="vh">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.tMs}>
                <td>
                  <CameraCell name="time" seconds value={k.tMs} onCommit={set(k, 'tMs')} />
                </td>
                <td>
                  <CameraCell name="x" value={k.x} onCommit={set(k, 'x')} />
                </td>
                <td>
                  <CameraCell name="y" value={k.y} onCommit={set(k, 'y')} />
                </td>
                <td>
                  <CameraCell name="zoom" value={k.zoom} onCommit={set(k, 'zoom')} />
                </td>
                <td>
                  <CameraCell name="roll" value={k.rotDeg ?? 0} onCommit={set(k, 'rotDeg')} />
                </td>
                <td>
                  <select className="cell" aria-label="ease" value={k.ease ?? 'linear'} onChange={(e) => set(k, 'ease')(e.target.value)}>
                    {EASES.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <button type="button" className="ibtn sm" aria-label={`Remove the key at ${secText(k.tMs)} s`} title="Remove key" onClick={() => void onTool('studio_camera_keys_set', { scene: scene.id, remove: [k.tMs] })}>
                    <Icon name="x" small />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="note">The film's 2D camera pans, zooms and rolls the whole frame. An engine's own 3D camera is one of its params.</p>
    </div>
  );
}

// ── narration ─────────────────────────────────────────────────────────────────────────────────────────────────────
function NarrationTab({ spec, scene, onTool }: { spec: FilmSpec; scene: Scene; onTool: RunTool }): React.ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  const langs = [...new Set([...spec.languages, ...scene.sentences.flatMap((s) => Object.keys(s.text))])];
  return (
    <div className="insp-body" role="tabpanel" id="insp-narration" aria-labelledby="itab-narration">
      <div className="sec-h">
        <h3>Narration</h3>
        <span className="meta">
          {scene.sentences.length} lines · {langs.map(langName).join(', ')}
        </span>
      </div>
      {scene.sentences.length === 0 ? (
        <div className="empty">
          <b>Silent scene</b>
          <p>No narration lines in this scene; the film plays it without words.</p>
        </div>
      ) : null}
      {scene.sentences.map((s) => {
        const set = (args: Record<string, unknown>): void => void onTool('studio_sentence_set', { scene: scene.id, sentence: s.id, ...args }, { quiet: true });
        const text = s.text[langs[0] ?? 'en'] ?? Object.values(s.text)[0] ?? '';
        const range = `${secText(s.startMs)}–${secText(s.endMs)}`;
        if (open !== s.id) {
          return (
            <button key={s.id} type="button" className="sent" aria-expanded={false} onClick={() => setOpen(s.id)}>
              <span className="tm">{range}</span>
              <span className="tx">{text}</span>
            </button>
          );
        }
        return (
          <div key={s.id} className="sent-edit">
            <Row
              label="Time"
              control={(id) => (
                <span className="pair">
                  <NumInput id={id} name="sentence start" seconds unit="s" value={s.startMs} onCommit={(startMs) => set({ startMs })} />
                  <NumInput name="sentence end" seconds unit="s" value={s.endMs} onCommit={(endMs) => set({ endMs })} />
                </span>
              )}
            />
            {langs.map((lang) => (
              <Row key={lang} wide label={langName(lang)} control={(id) => <TextInput id={id} name={`${s.id} ${lang}`} value={s.text[lang] ?? ''} onCommit={(v) => set({ text: { [lang]: v } })} />} />
            ))}
            <div className="acts">
              <span className="mono">{s.id}</span>
              <span className="sp" style={{ flex: 1 }} />
              <button type="button" className="btn sm" aria-expanded onClick={() => setOpen(null)}>
                Done
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── neural (the pass and its runs come with the next change; until then it says what is there) ──────────────────────
function NeuralTab({ scene }: { scene: Scene }): React.ReactElement {
  const passes = scene.neural ?? [];
  return (
    <div className="insp-body" role="tabpanel" id="insp-neural" aria-labelledby="itab-neural">
      <div className="sec-h">
        <h3>Neural</h3>
        <span className="meta">{passes.length} passes</span>
      </div>
      {passes.length === 0 ? (
        <div className="empty">
          <b>No neural pass on this scene</b>
          <p>A neural pass turns the scene's control pack into video, one run per model and seed, and checks each run against the pack.</p>
        </div>
      ) : (
        passes.map((p) => (
          <p key={p.id} className="note">
            {p.id} · {p.adapter} · {p.runs.length} runs{p.pick ? ` · picked ${p.pick}` : ''}
          </p>
        ))
      )}
    </div>
  );
}

// ── the inspector ─────────────────────────────────────────────────────────────────────────────────────────────────
const TABS: { id: InspectorTab; label: string }[] = [
  { id: 'layers', label: 'Layers' },
  { id: 'artifacts', label: 'Artifacts' },
  { id: 'neural', label: 'Neural' },
  { id: 'camera', label: 'Camera' },
  { id: 'narration', label: 'Narration' },
];

interface Props {
  spec: FilmSpec;
  scene: Scene | undefined;
  hello: Hello | null;
  onTool: RunTool;
  tab: InspectorTab;
  onTab: (tab: InspectorTab) => void;
  layerId: string | null;
  onPickLayer: (id: string) => void;
  /** Scene time of the playhead when it is in this scene, else null. */
  localMs: number | null;
  missing: ReadonlySet<string>;
  /** A mark a tab carries (the Neural tab's out-of-date dot). */
  tabMark?: (tab: InspectorTab) => React.ReactNode;
}

export function Inspector({ spec, scene, hello, onTool, tab, onTab, layerId, onPickLayer, localMs, missing, tabMark }: Props): React.ReactElement {
  if (!scene) {
    return (
      <aside className="insp" aria-label="Inspector" data-testid="inspector">
        <div className="insp-body">
          <div className="empty">
            <b>No scene</b>
            <p>The film has no scenes yet. Add one with the + in the scene list.</p>
          </div>
        </div>
      </aside>
    );
  }
  const sceneArg = { scene: scene.id };
  const engines = hello?.engines ?? {};
  const setScene = (args: Record<string, unknown>): void => void onTool('studio_scene_set', { ...sceneArg, ...args }, { quiet: true });
  return (
    <aside className="insp" aria-label="Inspector" data-testid="inspector">
      <div className="ih">
        <div className="ih-top">
          <span className="no">{scene.id}</span>
          <h2>
            <SceneTitle key={scene.id} value={scene.title} onCommit={(title) => setScene({ title })} />
          </h2>
          {scene.parked ? <span className="tag">Parked</span> : null}
          <Menu
            label="Scene actions"
            items={[
              { label: scene.parked ? 'Unpark' : 'Park', onPick: () => void onTool('studio_scene_park', { ...sceneArg, parked: !scene.parked }) },
              { label: 'Add a scene after this one', onPick: () => void onTool('studio_scene_add', { durMs: 5000, after: scene.id }) },
            ]}
          />
        </div>
        <div className="ih-fields">
          <div className="mf">
            <label htmlFor="scene-dur">Duration</label>
            <NumInput id="scene-dur" name="duration" seconds unit="s" value={scene.durMs} onCommit={(durMs) => setScene({ durMs })} />
          </div>
          <div className="mf">
            <label htmlFor="scene-pause">Pause after</label>
            <NumInput id="scene-pause" name="pause after" seconds unit="s" value={scene.pauseMs} onCommit={(pauseMs) => setScene({ pauseMs })} />
          </div>
          <div className="mf">
            <label htmlFor="scene-tr">Transition in</label>
            <span className="pair">
              <SelectInput id="scene-tr" name="transition" value={scene.transitionIn.kind} options={TRANSITIONS} onCommit={(kind) => setScene({ transitionIn: { ...scene.transitionIn, kind } })} />
              <NumInput name="transition length" seconds unit="s" value={scene.transitionIn.ms} onCommit={(ms) => setScene({ transitionIn: { ...scene.transitionIn, ms } })} />
            </span>
          </div>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="Inspector">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`itab-${t.id}`}
            aria-controls={`insp-${t.id}`}
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            className="tab"
            onClick={() => onTab(t.id)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]!;
              onTab(next.id);
              (e.currentTarget.parentElement?.querySelector(`#itab-${next.id}`) as HTMLElement | null)?.focus();
            }}
          >
            {t.label}
            {tabMark?.(t.id)}
          </button>
        ))}
      </div>
      {tab === 'layers' ? <LayersTab spec={spec} scene={scene} hello={hello} layerId={layerId} onPickLayer={onPickLayer} onTool={onTool} /> : null}
      {tab === 'artifacts' ? <ArtifactsTab scene={scene} engines={engines} missing={missing} onTool={onTool} /> : null}
      {tab === 'neural' ? <NeuralTab scene={scene} /> : null}
      {tab === 'camera' ? <CameraTab scene={scene} localMs={localMs} onTool={onTool} /> : null}
      {tab === 'narration' ? <NarrationTab spec={spec} scene={scene} onTool={onTool} /> : null}
    </aside>
  );
}

function SceneTitle({ value, onCommit }: { value: string; onCommit: (v: string) => void }): React.ReactElement {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      className="ih-title"
      value={text}
      aria-label="title"
      title="Scene title: click to rename"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => (text.trim() !== '' && text !== value ? onCommit(text) : setText(value))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
