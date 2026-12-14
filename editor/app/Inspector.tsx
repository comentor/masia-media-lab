/**
 * The inspector: the selected scene's header (title, length, pause, transition) and five tabs — Layers (the stack, then the selected
 * layer's fields and its engine's params), Artifacts, Neural, Camera and Narration. Every edit goes through `onTool`, the same tools
 * the prompt and an MCP client use; a field whose edit is refused says why under itself and keeps what was typed.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FLIGHT_SCENES,
  isEngineLayer,
  pickedSceneTake,
  pickedTake,
  sceneParamsHash,
  sceneTakeAt,
  sceneTakeStale,
  takeStale,
  type Artifact,
  type CameraKey,
  type FilmSpec,
  type Layer,
  type NeuralPass,
  type NeuralRun,
  type Scene,
  type VoiceTakeMade,
} from '@masia-media-lab/spec';
import type { LogEntry } from '@masia-media-lab/studio-tools';
import { renderBlenderFrame, type BlenderFrameAnswer, type EngineSchema, type Hello, type ParamSchema, type RenderProgress, type ToolAnswer, type ViewerLinks, type WorldExplorer } from './api';
import { NumInput, RemoveButton, Row, Seg, SelectInput, TextInput } from './fields';
import { Icon, kindIcon } from './icons';
import { Menu } from './Menu';
import type { VoicePick } from './SoundLanes';
import {
  artifactGeneratorsOf,
  artifactLayersOf,
  artifactUsersOf,
  basenameOf,
  bytesText,
  cameraKeyAt,
  framesUnder,
  isPictureSrc,
  langName,
  layerWhat,
  mediaUrl,
  narrationHeader,
  neuralPair,
  neuralRunPassed,
  newCameraKey,
  paramChangesSince,
  filmValueOf,
  paramChanged,
  paramPatch,
  paramValueOf,
  resetPatch,
  secText,
  shortHash,
  shortModels,
  topFirst,
} from './model';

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

/** The engine params of a layer in the film the draft was opened from (the server's `filmParams`); none for a layer added since. */
type BaseParams = Readonly<Record<string, number | string | boolean>> | undefined;
const baseParamsOf = (hello: Hello | null, sceneId: string, layerId: string): BaseParams => hello?.filmParams?.[sceneId]?.[layerId];

/** Whether a layer's param is not what the film the draft was opened from has (its own value, else the engine's default). */
const changedParam = (layer: Layer, name: string, schema: ParamSchema, base: BaseParams): boolean => paramChanged(layer.params?.[name], name, schema, base);

/** What a reset of a param puts back, in words: the film's value, or the engine's default when the film does not set it. */
const resetWords = (name: string, schema: ParamSchema, base: BaseParams): string => {
  const fv = filmValueOf(name, schema, base);
  return fv.from === 'film' ? `film value ${shownValue(fv.value)}` : `engine default ${shownValue(fv.value)} (the film does not set it)`;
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

function ParamField({ name, schema, layer, scene, base, onSet, onReset, onFocus }: { name: string; schema: ParamSchema; layer: Layer; scene: Scene; base: BaseParams; onSet: (v: ParamValue) => Promise<ToolAnswer>; onReset: () => Promise<ToolAnswer>; onFocus: () => void }): React.ReactElement {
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
      mod={changedParam(layer, name, schema, base)}
      onFocus={onFocus}
      control={control}
      reset={
        changedParam(layer, name, schema, base) ? (
          <button type="button" className="pf-r" title={`Reset to ${resetWords(name, schema, base)}`} aria-label={`Reset ${name} to ${filmValueOf(name, schema, base).from === 'film' ? 'film value' : 'engine default'}`} onClick={() => answer(onReset())}>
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
function ParamDoc({ name, schema, base }: { name: string; schema: ParamSchema; base: BaseParams }): React.ReactElement {
  const range = schema.minimum !== undefined || schema.maximum !== undefined ? `${schema.minimum ?? '…'} to ${schema.maximum ?? '…'}${schema.unit ? ` ${schema.unit}` : ''}` : schema.enum ? schema.enum.map(String).join(' · ') : null;
  return (
    <div className="insp-doc" aria-live="polite">
      <b>{schema.title ?? name}</b>
      <span className="mono">{name}</span>
      {range ? <span className="rng">{range} · </span> : null}
      <span className="rng">{resetWords(name, schema, base)}</span>
      {schema.description ? <p>{schema.description}</p> : null}
    </div>
  );
}

function EngineParams({ scene, layer, engine, base, onTool, onDoc }: { scene: Scene; layer: Layer; engine: EngineSchema | undefined; base: BaseParams; onTool: RunTool; onDoc: (name: string) => void }): React.ReactElement {
  const props = engine?.properties;
  const set = (name: string) => (v: ParamValue) => onTool('studio_engine_params_set', { scene: scene.id, layer: layer.id, params: paramPatch(name, v, props?.[name]) }, { quiet: true });
  const reset = (name: string) => () => onTool('studio_engine_params_set', { scene: scene.id, layer: layer.id, params: resetPatch(name, base) }, { quiet: true });
  const names = props ? Object.keys(props) : Object.keys(layer.params ?? {});
  const groups = paramGroups(names, props);
  const changed = (list: readonly string[]): number => list.filter((n) => changedParam(layer, n, props?.[n] ?? {}, base)).length;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(groups.filter((g) => changed(g.names) > 0).map((g) => g.group)));
  const [newName, setNewName] = useState('');
  const [newValue, setNewValue] = useState('');
  const total = changed(names);

  const fields = (list: readonly string[]): React.ReactElement[] =>
    list.map((name) => <ParamField key={`${layer.id}/${name}`} name={name} schema={props?.[name] ?? {}} layer={layer} scene={scene} base={base} onSet={set(name)} onReset={reset(name)} onFocus={() => onDoc(name)} />);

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
function LayerDetail({ spec, scene, layer, engine, base, viewers, blenderScenes, explorers, localMs, onTool, onDoc }: { spec: FilmSpec; scene: Scene; layer: Layer; engine: EngineSchema | undefined; base: BaseParams; viewers: Record<string, ViewerLinks>; blenderScenes: readonly string[]; explorers: Record<string, WorldExplorer>; localMs: number | null; onTool: RunTool; onDoc: (name: string | null) => void }): React.ReactElement {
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
        <button
          type="button"
          className={`btn sm${layer.parked ? '' : ' ghost'}`}
          aria-pressed={!layer.parked}
          title={layer.parked ? 'Draw this layer: it is kept with the scene but not drawn' : 'Keep this layer with the scene but stop drawing it'}
          onClick={() => answer(onTool('studio_layer_set', { scene: scene.id, layer: layer.id, parked: !layer.parked }, { quiet: true }))}
        >
          {layer.parked ? 'Turn on' : 'Park'}
        </button>
        {picture ? (
          <button type="button" className="btn sm ghost" title="Take it off the timeline; it stays on the scene's shelf" onClick={() => void onTool('studio_frame_shelve', { scene: scene.id, layer: layer.id })}>
            Shelve
          </button>
        ) : null}
        <RemoveButton label="Remove" onConfirm={() => void onTool('studio_layer_remove', { scene: scene.id, layer: layer.id })} />
      </div>
      {layer.generator && viewers[layer.generator] ? (
        <div className="acts viewer-row">
          <ViewerButtons generators={[layer.generator]} viewers={viewers} scene={scene} layerId={layer.id} />
          {!layer.viewer ? <ExploreLink explorer={Object.values(explorers).find((x) => x.generators.includes(layer.generator!))} scene={scene} layer={layer} /> : null}
        </div>
      ) : null}
      {layer.viewer ? <LayerViewerRow scene={scene} layer={layer} blenderScenes={blenderScenes} explorers={explorers} localMs={localMs} /> : null}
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
          <EngineParams key={layer.id} scene={scene} layer={layer} engine={engine} base={base} onTool={onTool} onDoc={onDoc} />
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

function LayersTab({ spec, scene, hello, layerId, localMs, onPickLayer, onTool, hiddenLayers, onToggleLayer }: { spec: FilmSpec; scene: Scene; hello: Hello | null; layerId: string | null; localMs: number | null; onPickLayer: (id: string) => void; onTool: RunTool; hiddenLayers?: ReadonlySet<string> | undefined; onToggleLayer?: ((id: string) => void) | undefined }): React.ReactElement {
  const [adding, setAdding] = useState(false);
  const [doc, setDoc] = useState<string | null>(null);
  const engines = hello?.engines ?? {};
  const stack = topFirst(scene.layers);
  // nothing picked yet: the top layer that plays, not a parked one kept beside the film
  const layer = scene.layers.find((l) => l.id === layerId) ?? stack.find((l) => !l.parked) ?? stack[0];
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
              const changed = props ? Object.keys(props).filter((n) => changedParam(l, n, props[n]!, baseParamsOf(hello, scene.id, l.id))).length : 0;
              const extras = [l.opacity !== 1 ? `opacity ${l.opacity}` : '', l.blend && l.blend !== 'normal' ? l.blend : ''].filter(Boolean);
              const off = hiddenLayers?.has(l.id) ?? false;
              return (
                <li key={l.id} data-testid={`layer-${l.id}`} className={[off ? 'hidden' : '', l.parked ? 'parked' : ''].filter(Boolean).join(' ') || undefined}>
                  {onToggleLayer ? (
                    // named Hide/Show only: the row's own button is the one named by the layer
                    <button type="button" className="ibtn sm eye" aria-pressed={!off} aria-label={off ? 'Show' : 'Hide'} title={`${off ? 'Show' : 'Hide'} ${l.id} in the preview (the film keeps it)`} onClick={() => onToggleLayer(l.id)}>
                      <Icon name={off ? 'eyeOff' : 'eye'} small />
                    </button>
                  ) : null}
                  <button type="button" className="lyr" aria-current={l.id === layer?.id} onClick={() => onPickLayer(l.id)}>
                    <span className="kind">
                      <Icon name={kindIcon(l.kind)} />
                    </span>
                    <span className="nm">{l.id}</span>
                    <span className="ds">{[layerWhat(l), ...extras].join(' · ')}</span>
                    <span className="ex">
                      {l.parked ? <span className="tag" title="Kept with the scene, not drawn: select it and turn it on">parked</span> : null}
                      {changed > 0 ? <span className="tag accent">{changed} changed</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {layer ? (
          <>
            <div className="divider" />
            <LayerDetail key={layer.id} spec={spec} scene={scene} layer={layer} engine={engine} base={baseParamsOf(hello, scene.id, layer.id)} viewers={hello?.viewers ?? {}} blenderScenes={hello?.blenderScenes ?? []} explorers={hello?.explorers ?? {}} localMs={localMs} onTool={onTool} onDoc={setDoc} />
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
          <ParamDoc name={doc} schema={docSchema} base={layer ? baseParamsOf(hello, scene.id, layer.id) : undefined} />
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
/**
 * The local viewer of an engine, opened on a scene's layer when the engine flies a camera path (`?scene=<id>&layer=<id>`): its
 * "Save to scene" then writes the recorded path into that layer through the flight tools.
 */
function viewerHref(local: string, generator: string, scene: Scene | undefined, layerId?: string): string {
  if (!scene || !(FLIGHT_SCENES as readonly string[]).includes(generator)) return local;
  const layer = layerId ?? scene.layers.find((l) => l.generator === generator)?.id;
  return layer ? `${local}?scene=${encodeURIComponent(scene.id)}&layer=${encodeURIComponent(layer)}` : local;
}

/**
 * "Render scene": the scene's parked engine layers alone, through `studio_scene_render`, at a third of the film's size. The video
 * comes back as a new parked video layer of the scene; while the export runs, the button shows its frame count.
 */
function RenderScene({ scene, progress, onTool }: { scene: Scene; progress: RenderProgress | null; onTool: RunTool }): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  const count = busy && progress?.scene === scene.id ? ` ${progress.done}/${progress.total}` : '';
  const run = (): void => {
    setBusy(true);
    setSaid(null);
    void onTool('studio_scene_render', { scene: scene.id, layers: 'engine', scale: 0.33 })
      .then((a) => setSaid({ text: a.success ? `${String(a['file'])}, ${String(a['seconds'])} s: parked layer ${String(a['layer'])}` : a.message, bad: !a.success }))
      .finally(() => setBusy(false));
  };
  return (
    <span className="render-scene" data-testid="render-scene">
      <button type="button" className="btn sm" disabled={busy || scene.parked} onClick={run} title="Render this scene's engine layers alone to a video; it comes back as a new parked video layer">
        <Icon name="play" small /> {busy ? `Rendering${count}` : 'Render scene'}
      </button>
      {busy && progress?.scene === scene.id && progress.total > 0 ? <progress max={progress.total} value={progress.done} aria-label="Render progress" /> : null}
      {said ? <span className={said.bad ? 'render-said bad' : 'render-said'} role={said.bad ? 'alert' : 'status'}>{said.text}</span> : null}
    </span>
  );
}

/**
 * A layer's own viewer (`layer.viewer`). A page opens in a new tab, never inside the editor: a published one by its address, a
 * folder of the film's served sandboxed under /layer-viewers/. A Blender viewer is a panel: one frame at the playhead, rendered by
 * the package that declares the scene, with the time it took, or what is missing and the command that fixes it.
 */
function LayerViewerRow({ scene, layer, blenderScenes, explorers, localMs }: { scene: Scene; layer: Layer; blenderScenes: readonly string[]; explorers: Record<string, WorldExplorer>; localMs: number | null }): React.ReactElement | null {
  const v = layer.viewer;
  if (!v) return null;
  if (v.kind === 'three') {
    const href = v.url ?? `/layer-viewers/${encodeURIComponent(scene.id)}/${encodeURIComponent(layer.id)}/`;
    return (
      <div className="acts viewer-row">
        <a className="btn sm" href={href} target="_blank" rel="noopener noreferrer" data-testid="layer-viewer" title={v.url ? `The layer's own viewer, a published page: ${v.url}` : `The layer's own viewer, the folder ${v.dir} of the film, served sandboxed`}>
          <Icon name="play" small /> Open layer viewer
        </a>
        <span className="meta mono">{v.url ?? v.dir}</span>
      </div>
    );
  }
  return <BlenderPanel scene={scene} layer={layer} blenderScene={v.scene} path={v.path} declared={blenderScenes.includes(v.scene)} explorer={explorers[v.scene]} localMs={localMs} />;
}

/**
 * The page that flies a Blender scene's world at full scale, opened on this layer (`?scene=<id>&layer=<id>`): its "Save to scene"
 * gives the layer the recorded path as its Blender viewer's own (km, the film world's frame, through `studio_viewer_set`).
 */
function ExploreLink({ explorer, scene, layer }: { explorer: WorldExplorer | undefined; scene: Scene; layer: Layer }): React.ReactElement | null {
  if (!explorer) return null;
  const href = `${explorer.href}?scene=${encodeURIComponent(scene.id)}&layer=${encodeURIComponent(layer.id)}`;
  return (
    <a className="btn sm" href={href} target="_blank" rel="noopener noreferrer" data-testid="explore-world" title="Fly the film's world at full scale; a recorded path saved there becomes this layer's Blender viewer path (km)">
      <Icon name="play" small /> Explore the world
    </a>
  );
}

function BlenderPanel({ scene, layer, blenderScene, path, declared, explorer, localMs }: { scene: Scene; layer: Layer; blenderScene: string; path: string | undefined; declared: boolean; explorer: WorldExplorer | undefined; localMs: number | null }): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<BlenderFrameAnswer | null>(null);
  const atMs = localMs ?? layer.startMs;
  const run = (): void => {
    setBusy(true);
    setAnswer(null);
    void renderBlenderFrame(scene.id, layer.id, atMs)
      .then(setAnswer, (err: unknown) => setAnswer({ ok: false, reason: err instanceof Error ? err.message : String(err) }))
      .finally(() => setBusy(false));
  };
  return (
    <div className="blender-panel" data-testid="blender-panel">
      <div className="acts">
        <button type="button" className="btn sm" disabled={busy || !declared} onClick={run} title={declared ? 'Render the frame at the playhead in Blender, at preview quality (960x540, 8 samples)' : `No package declares the Blender scene ${blenderScene}`}>
          <Icon name="play" small /> {busy ? 'Rendering in Blender…' : 'Render frame in Blender'}
        </button>
        <span className="meta">
          {blenderScene} · {path ?? "the scene's own flight"} · at {secText(Math.max(0, atMs - layer.startMs))} s of the layer
        </span>
        <ExploreLink explorer={explorer} scene={scene} layer={layer} />
      </div>
      {!declared ? <p className="render-said bad" role="alert">No package declares the Blender scene {blenderScene}.</p> : null}
      {answer?.ok ? (
        <figure className="blender-frame">
          <img src={answer.image} alt={`Blender frame ${answer.frame} of ${answer.path}`} data-testid="blender-image" />
          <figcaption className="render-said" role="status" data-testid="blender-said">
            frame {answer.frame} ({secText(answer.atS * 1000)} s of the path), {answer.size}, {answer.samples} samples: {answer.seconds} s
          </figcaption>
        </figure>
      ) : null}
      {answer && !answer.ok ? (
        <div className="render-said bad" role="alert" data-testid="blender-said">
          {answer.reason}
          {answer.run ? (
            <>
              {' '}Run: <code className="mono">{answer.run}</code>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The viewer buttons of the engines named: the one the editor serves, and the published copy when there is one. */
function ViewerButtons({ generators, viewers, scene, layerId }: { generators: readonly string[]; viewers: Record<string, ViewerLinks>; scene?: Scene; layerId?: string }): React.ReactElement | null {
  const have = generators.filter((g) => viewers[g]);
  if (have.length === 0) return null;
  return (
    <span className="viewer-links">
      {have.map((g) => (
        <span key={g} className="pair">
          <a className="btn sm" href={viewerHref(viewers[g]!.local, g, scene, layerId)} target="_blank" rel="noopener noreferrer" data-testid={`viewer-${g}`} title={`The ${g} package's own 3D viewer, built and served by this editor`}>
            <Icon name="play" small /> Open {g} viewer
          </a>
          {viewers[g]!.pages ? (
            <a className="btn sm ghost" href={viewers[g]!.pages} target="_blank" rel="noopener noreferrer" title="The same viewer, published">
              published
            </a>
          ) : null}
        </span>
      ))}
    </span>
  );
}

/** What a click on an artifact opens: the picture, the clip, the sound, the data, or where the file is. */
function ArtifactPreview({ a }: { a: Artifact }): React.ReactElement {
  const url = mediaUrl(a.src);
  if (isPictureSrc(a) || (a.kind === 'sprite-pack' && /\.(png|jpe?g|webp)$/i.test(a.src))) return <img className="art-pv-media" src={url} alt={a.title} />;
  if (a.kind === 'video') return <video className="art-pv-media" src={url} controls muted playsInline preload="metadata" />;
  if (a.kind === 'audio') return <audio className="art-pv-audio" src={url} controls preload="none" />;
  if (a.kind === 'data') return <DataPreview url={url} />;
  return (
    <div className="art-pv-path">
      {/^https:\/\//.test(a.src) ? (
        <a href={a.src} target="_blank" rel="noreferrer" className="mono">
          {a.src}
        </a>
      ) : (
        <span className="mono" title="relative to the film file">
          {a.src}
        </span>
      )}
    </div>
  );
}

const DATA_PREVIEW_CHARS = 6000;

function DataPreview({ url }: { url: string }): React.ReactElement {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setText(null);
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((t) => {
        let pretty = t;
        try {
          pretty = JSON.stringify(JSON.parse(t), null, 1);
        } catch {
          // not JSON: shown as it is
        }
        if (live) setText(pretty.length > DATA_PREVIEW_CHARS ? `${pretty.slice(0, DATA_PREVIEW_CHARS)}\n… ${pretty.length - DATA_PREVIEW_CHARS} more characters` : pretty);
      })
      .catch((e: unknown) => live && setText(`Could not read it: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      live = false;
    };
  }, [url]);
  return <pre className="art-pv-data">{text ?? 'Reading…'}</pre>;
}

interface ArtifactCardProps {
  scene: Scene;
  a: Artifact;
  users: string[];
  /** The layers that use it, the one a click selects first. */
  layers: string[];
  /** The engines whose viewer it opens. */
  generators: string[];
  viewers: Record<string, ViewerLinks>;
  missing: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onSelectLayer: (id: string) => void;
  onPickLayer: (id: string) => void;
  onTool: RunTool;
}

function ArtifactCard({ scene, a, users, layers, generators, viewers, missing, open, onOpen, onSelectLayer, onPickLayer, onTool }: ArtifactCardProps): React.ReactElement {
  const [copied, setCopied] = useState(false);
  // the player reports what it could not open; a picture the card itself fails to load is just as missing
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [a.src]);
  const gone = missing || broken;
  const toggle = (): void => {
    if (!open && layers[0]) onSelectLayer(layers[0]);
    onOpen(!open);
  };
  return (
    <div className={`art${open ? ' open' : ''}`} data-testid="artifact" data-artifact={a.id}>
      <button type="button" className={`art-th${gone ? ' miss' : ''}`} aria-label={`${open ? 'Close' : 'Open'} ${a.title}`} aria-expanded={open} onClick={toggle}>
        {isPictureSrc(a) && !gone ? <img src={mediaUrl(a.src)} alt="" loading="lazy" onError={() => setBroken(true)} /> : <Icon name={gone ? 'alert' : kindIcon(a.kind)} />}
      </button>
      <div style={{ minWidth: 0 }}>
        <button type="button" className="art-tt" title={a.src} aria-expanded={open} onClick={toggle}>
          {a.title}
        </button>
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
            <span title="Remove its users, or point them at another artifact, to detach it">
              Used by {users.join(', ')} · cannot be detached while in use
            </span>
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
        {open ? (
          <div className="art-pv" data-testid="artifact-preview">
            <ArtifactPreview a={a} />
            <div className="acts">
              <ViewerButtons generators={generators} viewers={viewers} />
              {layers.map((id) => (
                <button key={id} type="button" className="btn sm ghost" title="Show the layer in the Layers tab" onClick={() => onPickLayer(id)}>
                  Layer {id}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

interface ArtifactsTabProps {
  spec: FilmSpec;
  scene: Scene;
  engines: Record<string, EngineSchema>;
  viewers: Record<string, ViewerLinks>;
  missing: ReadonlySet<string>;
  onSelectLayer: (id: string) => void;
  onPickLayer: (id: string) => void;
  onTool: RunTool;
}

function ArtifactsTab({ spec, scene, engines, viewers, missing, onSelectLayer, onPickLayer, onTool }: ArtifactsTabProps): React.ReactElement {
  const list = scene.artifacts ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => setOpenId(null), [scene.id]);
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
        <ArtifactCard
          key={a.id}
          scene={scene}
          a={a}
          users={artifactUsersOf(scene, a.id, engines, spec)}
          layers={artifactLayersOf(scene, a.id, engines)}
          generators={artifactGeneratorsOf(scene, a.id, engines)}
          viewers={viewers}
          missing={missing.has(a.src)}
          open={openId === a.id}
          onOpen={(o) => setOpenId(o ? a.id : null)}
          onSelectLayer={onSelectLayer}
          onPickLayer={onPickLayer}
          onTool={onTool}
        />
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

// ── narration: the lines, their words in every language, and the voice takes that read them ─────────────────────────
const dateText = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
};
const timeText = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** Who made a take: its voice, then what made it and with which model. */
const takeWho = (made: VoiceTakeMade): string => [made.voice, made.adapter, made.model].filter((x, i, all) => x && all.indexOf(x) === i).join(' · ');

/** When a take was made: as the take says, else when the change log saw it added; null when neither knows. */
function takeWhen(made: VoiceTakeMade, log: readonly LogEntry[], path: string): string | null {
  if (made.at) return dateText(made.at);
  const e = [...log].reverse().find((x) => x.mode === 'write' && x.tool === 'studio_voice_take_add' && x.changes.some((c) => c.op === 'add' && (c.path === path || path.startsWith(`${c.path}.`) || path.startsWith(`${c.path}[`))));
  return e ? `${dateText(e.at)} ${timeText(e.at)}` : null;
}

/** One take heard at a time, from where its speech starts, for as long as the take is: [the take playing, start or stop one]. */
function useListen(): [string | null, (key: string, src: string, fromMs: number, durMs: number) => void] {
  const [playing, setPlaying] = useState<string | null>(null);
  const el = useRef<HTMLAudioElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = (): void => {
    el.current?.pause();
    clearTimeout(timer.current);
    setPlaying(null);
  };
  useEffect(
    () => () => {
      el.current?.pause();
      clearTimeout(timer.current);
    },
    [],
  );
  const toggle = (key: string, src: string, fromMs: number, durMs: number): void => {
    const again = playing === key;
    stop();
    if (again) return;
    const a = (el.current ??= new Audio());
    a.src = `${mediaUrl(src)}#t=${(fromMs / 1000).toFixed(3)}`;
    a.onended = stop;
    setPlaying(key);
    void a.play().then(
      () => {
        timer.current = setTimeout(stop, durMs + 100);
      },
      () => setPlaying(null),
    );
  };
  return [playing, toggle];
}

interface TakeView {
  /** `<lang>/<take>` for a scene take, `<lang>/<sentence>/<take>` for a sentence's. */
  key: string;
  id: string;
  lang: string;
  sentenceId?: string;
  src?: string;
  fromMs: number;
  durMs: number;
  made: VoiceTakeMade;
  picked: boolean;
  stale: boolean;
  /** Its path in the change log, `scenes[<scene>].voice.<lang>.takes[<take>]` (a sentence's take: `.sentences[<sentence>]` before `.voice`); the call that added it added this path or one that holds it. */
  path: string;
}

const takeKey = (lang: string, takeId: string, sentenceId?: string): string => (sentenceId ? `${lang}/${sentenceId}/${takeId}` : `${lang}/${takeId}`);

function TakeRow({ t, sceneId, sel, when, listening, onListen, onTool }: { t: TakeView; sceneId: string; sel: boolean; when: string | null; listening: boolean; onListen: () => void; onTool: RunTool }): React.ReactElement {
  const [refused, answer] = useAnswer();
  const args = { scene: sceneId, ...(t.sentenceId ? { sentence: t.sentenceId } : {}), lang: t.lang, take: t.id };
  return (
    <div className={`take${sel ? ' sel' : ''}`} data-take={t.key}>
      <span className="take-m">
        <span className="take-h">
          <span className="mono">{t.id}</span>
          <span className="who">{takeWho(t.made)}</span>
          {t.picked ? <span className="tag accent">plays</span> : null}
          {t.stale ? (
            <span className="tag stale" title="The take reads other words than the text has now">
              stale
            </span>
          ) : null}
        </span>
        <span className="take-d">
          {when ?? 'date not recorded'} · {(t.durMs / 1000).toFixed(2)} s
        </span>
      </span>
      <span className="take-a">
        <button type="button" className="ibtn sm" aria-label={`${listening ? 'Stop' : 'Listen to'} take ${t.id}`} title={listening ? 'Stop' : 'Listen to this take'} disabled={!t.src} onClick={onListen}>
          <Icon name={listening ? 'stop' : 'play'} small />
        </button>
        <button type="button" className="ibtn sm" aria-pressed={t.picked} aria-label={`Pick take ${t.id}`} title={t.picked ? 'This take plays' : 'Make this take the one that plays'} onClick={() => answer(onTool('studio_voice_take_pick', args, { quiet: true }))}>
          <Icon name="check" small />
        </button>
        <RemoveButton label="Remove" onConfirm={() => answer(onTool('studio_voice_take_remove', args, { quiet: true }))} />
      </span>
      {refused ? (
        <span className="pf-msg take-msg" role="alert">
          <span>{refused}</span>
        </span>
      ) : null}
    </div>
  );
}

/** A sentence's text in one language: written by `studio_sentence_set`; a refusal stays under the field. */
function SentenceText({ sceneId, sentenceId, lang, value, onTool }: { sceneId: string; sentenceId: string; lang: string; value: string; onTool: RunTool }): React.ReactElement {
  const [refused, answer] = useAnswer();
  return (
    <Row
      wide
      label={langName(lang)}
      control={(id) => <TextInput id={id} name={`${sentenceId} ${lang}`} value={value} bad={refused !== null} onCommit={(v) => answer(onTool('studio_sentence_set', { scene: sceneId, sentence: sentenceId, text: { [lang]: v } }, { quiet: true }))} />}
      msg={
        refused ? (
          <span className="pf-msg" role="alert">
            <span>{refused}</span>
          </span>
        ) : null
      }
    />
  );
}

function SentenceTime({ sceneId, sentenceId, startMs, endMs, onTool }: { sceneId: string; sentenceId: string; startMs: number; endMs: number; onTool: RunTool }): React.ReactElement {
  const [refused, answer] = useAnswer();
  const set = (args: Record<string, unknown>): void => answer(onTool('studio_sentence_set', { scene: sceneId, sentence: sentenceId, ...args }, { quiet: true }));
  return (
    <Row
      label="Time"
      control={(id) => (
        <span className="pair">
          <NumInput id={id} name="sentence start" seconds unit="s" value={startMs} bad={refused !== null} onCommit={(v) => set({ startMs: v })} />
          <NumInput name="sentence end" seconds unit="s" value={endMs} bad={refused !== null} onCommit={(v) => set({ endMs: v })} />
        </span>
      )}
      msg={
        refused ? (
          <span className="pf-msg" role="alert">
            <span>{refused} Drag an edge on the timeline, or type the time again.</span>
          </span>
        ) : null
      }
    />
  );
}

function NarrationTab({ spec, scene, lang, log, pick, onTool }: { spec: FilmSpec; scene: Scene; lang: string; log: readonly LogEntry[]; pick: (VoicePick & { n: number }) | null; onTool: RunTool }): React.ReactElement {
  const [open, setOpen] = useState<string | null>(null);
  const [playing, listen] = useListen();
  const langs = [...new Set([lang, ...spec.languages, ...scene.sentences.flatMap((s) => Object.keys(s.text))])];
  const srcOf = (artifact: string): string | undefined => (scene.artifacts ?? []).find((a) => a.id === artifact)?.src;
  const selKey = pick ? takeKey(pick.lang, pick.takeId, pick.takeSentenceId) : null;

  // a voice clip picked on the timeline: open its sentence, and bring its take into view
  useEffect(() => {
    if (!pick) return;
    if (pick.sentenceId) setOpen(pick.sentenceId);
    const t = setTimeout(() => document.querySelector(`[data-take="${CSS.escape(takeKey(pick.lang, pick.takeId, pick.takeSentenceId))}"]`)?.scrollIntoView({ block: 'nearest' }), 0);
    return () => clearTimeout(t);
  }, [pick?.n]);

  const sceneTakes: TakeView[] = langs.flatMap((l) => {
    const v = scene.voice?.[l];
    const playsNow = pickedSceneTake(scene, l);
    return (v?.takes ?? []).map((t) => ({
      key: takeKey(l, t.id), id: t.id, lang: l, fromMs: t.speechStartMs, durMs: t.durMs, made: t.made, picked: t.id === playsNow?.id,
      stale: sceneTakeStale(scene, l, t), path: `scenes[${scene.id}].voice.${l}.takes[${t.id}]`, ...(srcOf(t.artifact) ? { src: srcOf(t.artifact)! } : {}),
    }));
  });
  const row = (t: TakeView): React.ReactElement => (
    <TakeRow
      key={t.key}
      t={t}
      sceneId={scene.id}
      sel={t.key === selKey}
      when={takeWhen(t.made, log, t.path)}
      listening={playing === t.key}
      onListen={() => t.src && listen(t.key, t.src, t.fromMs, t.durMs)}
      onTool={onTool}
    />
  );

  return (
    <div className="insp-body" role="tabpanel" id="insp-narration" aria-labelledby="itab-narration">
      <div className="sec-h">
        <h3>Narration</h3>
        <span className="meta">{narrationHeader(scene, lang, spec.languages)}</span>
      </div>
      {sceneTakes.length > 0 ? (
        <div className="takes" aria-label="Takes of the whole scene">
          <div className="takes-h">
            <b>Whole scene</b>
            <span className="meta">one file for every line; plays instead of the line takes in its language</span>
          </div>
          {langs.map((l) => {
            const rows = sceneTakes.filter((t) => t.lang === l);
            if (rows.length === 0) return null;
            const t = pickedSceneTake(scene, l);
            return (
              <div key={l} className="takes-l">
                <span className="takes-lang">
                  {langName(l)}
                  {t ? <span className="meta"> · from {secText(sceneTakeAt(scene, t))} s</span> : null}
                </span>
                {rows.map(row)}
              </div>
            );
          })}
        </div>
      ) : null}
      {scene.sentences.length === 0 ? (
        <div className="empty">
          <b>Silent scene</b>
          <p>No narration lines in this scene; the film plays it without words.</p>
        </div>
      ) : null}
      {scene.sentences.map((s) => {
        const text = s.text[lang] ?? s.text[langs.find((l) => s.text[l] !== undefined) ?? ''] ?? '';
        const range = `${secText(s.startMs)}–${secText(s.endMs)}`;
        if (open !== s.id) {
          return (
            <button key={s.id} type="button" className="sent" aria-expanded={false} onClick={() => setOpen(s.id)}>
              <span className="tm">{range}</span>
              <span className="tx">{text}</span>
            </button>
          );
        }
        const lineTakes = langs.flatMap((l) => {
          const playsNow = pickedTake(s, l);
          return (s.voice?.[l]?.takes ?? []).map(
            (t): TakeView => ({
              key: takeKey(l, t.id, s.id), id: t.id, lang: l, sentenceId: s.id, fromMs: 0, durMs: t.durMs, made: t.made, picked: t.id === playsNow?.id,
              stale: takeStale(s, l, t), path: `scenes[${scene.id}].sentences[${s.id}].voice.${l}.takes[${t.id}]`, ...(srcOf(t.artifact) ? { src: srcOf(t.artifact)! } : {}),
            }),
          );
        });
        return (
          <div key={s.id} className="sent-edit">
            <SentenceTime sceneId={scene.id} sentenceId={s.id} startMs={s.startMs} endMs={s.endMs} onTool={onTool} />
            {langs.map((l) => (
              <SentenceText key={l} sceneId={scene.id} sentenceId={s.id} lang={l} value={s.text[l] ?? ''} onTool={onTool} />
            ))}
            <div className="takes" aria-label={`Takes of ${s.id}`}>
              <div className="takes-h">
                <b>Line takes</b>
                <span className="meta" title={lineTakes.length === 0 ? 'Filled by the studio_voice_take_add tool' : undefined}>{lineTakes.length === 0 ? 'none yet — ask for one in the prompt' : `${lineTakes.length}`}</span>
              </div>
              {langs.map((l) => {
                const rows = lineTakes.filter((t) => t.lang === l);
                if (rows.length === 0) return null;
                return (
                  <div key={l} className="takes-l">
                    <span className="takes-lang">
                      {langName(l)}
                      {pickedSceneTake(scene, l) ? <span className="meta"> · silent: the whole-scene take plays</span> : null}
                    </span>
                    {rows.map(row)}
                  </div>
                );
              })}
            </div>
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

// ── neural: the passes, their runs with the gates' numbers, the pair with and without control, a pack out of date ──────
const PASS_HINT = 'pnpm --filter @masia-media-lab/neural pass -- --pack <pack dir> --adapter fake --out <run dir> --json';

function ShapeGate({ run }: { run: NeuralRun }): React.ReactElement {
  const s = run.gates.shape;
  const ok = s.status === 'PASS';
  const under = framesUnder(run);
  const bar = s.failedFramesRelative !== null ? `their own bar (the pack's own reading less ${s.ownMargin})` : `the bar ${s.bar}`;
  const tip = `Shape ${ok ? 'passed' : 'failed'}: worst frame ${s.worstCorrelation.toFixed(3)} (frame ${s.worstFrame}), median ${s.medianCorrelation.toFixed(3)}; ${under} of ${s.frames} frames under ${bar}; reads ${s.reads}.`;
  return (
    <span className={`gate ${ok ? 'pass' : 'fail'}`} title={tip}>
      <Icon name={ok ? 'check' : 'x'} small />
      {s.worstCorrelation.toFixed(3)}
    </span>
  );
}

function FlickerGate({ run }: { run: NeuralRun }): React.ReactElement {
  const f = run.gates.flicker;
  if (!f) return <span className="gate diag" title="Flicker was not read for this run.">—</span>;
  if (f.status === 'SKIP') return <span className="gate diag" title="Flicker skipped: the clip is shorter than the gate's 2 s window.">skip</span>;
  const ok = f.status === 'PASS';
  const tip = `Flicker ${ok ? 'passed' : 'failed'}: ${f.flickeringWindows} of ${f.windows} windows flicker, strongest ${f.strongestLevels} levels, ${f.pops} pops.`;
  return (
    <span className={`gate ${ok ? 'pass' : 'fail'}`} title={tip}>
      <Icon name={ok ? 'check' : 'x'} small />
      {f.strongestLevels.toFixed(1)}
    </span>
  );
}

function SkyReading({ run }: { run: NeuralRun }): React.ReactElement {
  const k = run.gates.sky;
  if (!k || k.medianShare === null) return <span className="gate diag" title={k ? `Sky lit: no sky in the ${k.framesRead} frames read.` : 'Sky lit was not read for this run.'}>—</span>;
  const worst = k.worstShare !== null ? `, worst ${k.worstShare.toFixed(2)}${k.worstFrame !== null ? ` at frame ${k.worstFrame}` : ''}` : '';
  const tip = `Sky lit, reported and never judged: median share ${k.medianShare.toFixed(2)}${worst}; ${k.framesOver} of ${k.framesRead} frames over.`;
  return (
    <span className={`gate diag${k.framesOver > 0 ? ' over' : ''}`} title={tip}>
      {k.medianShare.toFixed(2)}
    </span>
  );
}

/** One side of the pair: the run, its frames under the bar out of the frames read, its shape gate. */
function Side({ label, run }: { label: string; run: NeuralRun }): React.ReactElement {
  return (
    <div className="vs">
      <div className="k" title={`${label} · ${run.id} · ${run.model} · seed ${run.seed}`}>
        {label} · {run.id}
      </div>
      <div className="big">
        <span>
          {framesUnder(run)} <small>/ {run.gates.shape.frames}</small>
        </span>
        <ShapeGate run={run} />
      </div>
      <div className="cap">frames under the bar</div>
    </div>
  );
}

function PassView({ scene, pass, now, log, onTool }: { scene: Scene; pass: NeuralPass; now: string; log: readonly LogEntry[]; onTool: RunTool }): React.ReactElement {
  const [refused, setRefused] = useState<{ run: string; message: string; failed: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const stale = pass.packRendered !== undefined && pass.packRendered.paramsHash !== now;
  const changes = stale ? paramChangesSince(log, scene.id, pass.packRendered?.draftVersion ?? 0) : [];
  const pair = neuralPair(pass.runs);
  const short = shortModels(pass.runs.map((r) => r.model));
  const bars = [...new Set(pass.runs.map((r) => r.gates.shape.bar))];
  const picked = pass.runs.find((r) => r.id === pass.pick);
  const shownBy = picked ? scene.layers.find((l) => l.kind === 'video' && l.src === picked.video) : undefined;

  const pick = (run: NeuralRun, acceptFailed = false): void =>
    void onTool('studio_neural_pick', { scene: scene.id, pass: pass.id, run: run.id, ...(acceptFailed ? { acceptFailed: true } : {}) }, { quiet: true }).then((a) =>
      setRefused(a.success ? null : { run: run.id, message: a.message, failed: run.gates.shape.status === 'FAIL' }),
    );
  const copy = (): void =>
    void navigator.clipboard?.writeText(now).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => setCopied(false),
    );

  return (
    <section className="np" aria-label={`Neural pass ${pass.id}`} data-testid={`neural-${pass.id}`}>
      <div className="np-h">
        <h3>Pass {pass.id}</h3>
        <span className="mono" title="Adapter: the video model's host">
          {pass.adapter}
        </span>
        <span className="meta">
          · pack {pass.controlPack} · {pass.runs.length} {pass.runs.length === 1 ? 'run' : 'runs'}
        </span>
        <span className="sp" />
        {stale ? (
          <span className="tag stale">
            <Icon name="clock" small />
            stale
          </span>
        ) : null}
      </div>

      {stale ? (
        <div className="banner" role="status">
          <Icon name="clock" />
          <div>
            <b>The control pack is older than the scene</b>
            <p>
              It was rendered from other engine params{pass.packRendered?.draftVersion !== undefined ? ` (draft v${pass.packRendered.draftVersion})` : ''}
              {changes.length > 0 ? (
                <>
                  ; changed since:{' '}
                  {changes.map((c, i) => (
                    <span key={c.name}>
                      {i > 0 ? ', ' : ''}
                      <span className="mono">{c.name}</span> at v{c.version}
                    </span>
                  ))}
                </>
              ) : null}
              . Every run here follows the older picture.
            </p>
            <p>
              Render the pack again from the scene, run the model on it and attach it with <span className="mono">packRendered.paramsHash</span> <span className="mono">{shortHash(now)}</span>.{' '}
              <button type="button" className="link" onClick={copy}>
                {copied ? 'Copied' : 'Copy the params hash'}
              </button>
            </p>
          </div>
        </div>
      ) : pass.packRendered === undefined ? (
        <div className="banner plain" role="note">
          <Icon name="info" />
          <div>
            <p>
              This pass does not say which params its pack was rendered from (<span className="mono">packRendered</span>), so the editor cannot tell whether it is out of date.
            </p>
          </div>
        </div>
      ) : null}

      {pass.runs.length === 0 ? (
        <div className="empty">
          <b>No runs yet</b>
          <p>Run the video model over the pack, then add the record it prints with studio_neural_run_add:</p>
          <pre>{PASS_HINT}</pre>
        </div>
      ) : (
        <>
          {pair ? (
            <>
              <div className="versus">
                <Side label={`With ${pair.steered.control}`} run={pair.steered} />
                <Side label="Without control" run={pair.bare} />
              </div>
              <p className="vs-cap">
                {pair.same
                  ? `Same model (${pair.steered.model}) and seed ${pair.steered.seed}: the control is the only difference.`
                  : `Different model or seed (${pair.steered.model} seed ${pair.steered.seed}, ${pair.bare.model} seed ${pair.bare.seed}): compare with care.`}
              </p>
            </>
          ) : (
            <p className="vs-cap">No pair to compare: a run made without control (control "none") with the same model and seed as a steered one shows what the pack adds.</p>
          )}
          <table className="runs" aria-label={`Runs of pass ${pass.id}`}>
            <colgroup>
              <col style={{ width: 22 }} />
              <col style={{ width: 30 }} />
              <col style={{ width: 38 }} />
              <col style={{ width: 46 }} />
              <col style={{ width: 32 }} />
              <col style={{ width: 60 }} />
              <col />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th>
                  <span className="vh">Pick</span>
                </th>
                <th>Run</th>
                <th>Model</th>
                <th>Control</th>
                <th className="r">Seed</th>
                <th className="r">
                  Shape<small>{bars.length === 1 ? `≥ ${bars[0]}` : 'own bars'}</small>
                </th>
                <th className="r">
                  Flicker<small>levels</small>
                </th>
                <th className="r">
                  Sky<small>lit</small>
                </th>
              </tr>
            </thead>
            <tbody>
              {pass.runs.map((r) => {
                const on = r.id === pass.pick;
                return (
                  <tr key={r.id} className={on ? 'pick' : undefined}>
                    <td>
                      <button
                        type="button"
                        className="radio"
                        aria-pressed={on}
                        aria-label={`Pick run ${r.id}`}
                        title={on ? `Run ${r.id} is picked` : `Pick run ${r.id}: it goes on the timeline as a video layer`}
                        onClick={() => (on ? undefined : pick(r))}
                      />
                    </td>
                    <td className="id" title={r.id}>
                      {r.id}
                    </td>
                    <td title={r.model}>{short.get(r.model)}</td>
                    <td title={r.control === undefined ? 'Not recorded' : undefined}>{r.control ?? '—'}</td>
                    <td className="r">{r.seed}</td>
                    <td className="r">
                      <ShapeGate run={r} />
                    </td>
                    <td className="r">
                      <FlickerGate run={r} />
                    </td>
                    <td className="r">
                      <SkyReading run={r} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {refused ? (
            <p className="pf-msg" role="alert">
              <span>{refused.message}</span>
              {refused.failed ? (
                <button type="button" className="link" onClick={() => pick(pass.runs.find((r) => r.id === refused.run)!, true)}>
                  Show it anyway
                </button>
              ) : null}
            </p>
          ) : null}
          <p className="legend">
            {picked ? (
              shownBy ? (
                <>
                  Picked run {picked.id} is on the timeline as layer <span className="mono">{shownBy.id}</span>.
                </>
              ) : (
                <>
                  Picked run {picked.id} is not on the timeline: no video layer plays <span className="mono">{picked.video}</span>.
                </>
              )
            ) : (
              'No run picked: pick one to put it on the timeline as a video layer.'
            )}{' '}
            A run passes when its shapes hold and it does not flicker{pass.runs.some((r) => !neuralRunPassed(r)) ? `; ${pass.runs.filter((r) => !neuralRunPassed(r)).length} here do not` : ''}.
          </p>
        </>
      )}
    </section>
  );
}

function NeuralTab({ scene, log, onTool }: { scene: Scene; log: readonly LogEntry[]; onTool: RunTool }): React.ReactElement {
  const passes = scene.neural ?? [];
  const now = useMemo(() => sceneParamsHash(scene), [scene]);
  if (passes.length === 0) {
    return (
      <div className="insp-body" role="tabpanel" id="insp-neural" aria-labelledby="itab-neural">
        <div className="empty">
          <b>No neural pass on this scene</b>
          <p>A neural pass renders the scene through a video model, steered by a control pack (depth, edges, masks) drawn from its engines. Each run is measured against the pack; the one you pick goes on the timeline as a video layer.</p>
          <p>Make one with the neural command, then record it with studio_neural_attach and studio_neural_run_add:</p>
          <pre>{PASS_HINT}</pre>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="insp-body" role="tabpanel" id="insp-neural" aria-labelledby="itab-neural">
        {passes.map((p) => (
          <PassView key={p.id} scene={scene} pass={p} now={now} log={log} onTool={onTool} />
        ))}
      </div>
      <div className="insp-doc">
        <b>Gates</b>
        <p>Shape: frame edges against the pack, worst frame shown. Flicker: strongest luma swing in 2 s. Sky lit: only reported.</p>
      </div>
    </>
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
  /** Selects a layer without leaving the tab (a click on an artifact); falls back to {@link Props.onPickLayer}. */
  onSelectLayer?: (id: string) => void;
  /** Scene time of the playhead when it is in this scene, else null. */
  localMs: number | null;
  missing: ReadonlySet<string>;
  /** A mark a tab carries (the Neural tab's out-of-date dot). */
  tabMark?: (tab: InspectorTab) => React.ReactNode;
  /** The change log: what changed since a control pack was rendered. */
  log?: readonly LogEntry[];
  /** The language the preview speaks (the timeline's pick): the Narration tab shows its text first. */
  lang?: string;
  /** A voice clip picked on the timeline, for the Narration tab to open. */
  voicePick?: (VoicePick & { n: number }) | null;
  /** Layers hidden in the preview, and the eye that hides one. */
  hiddenLayers?: ReadonlySet<string>;
  onToggleLayer?: (layerId: string) => void;
  /** The last frame count of a scene render the server is running. */
  render?: RenderProgress | null;
}

export function Inspector({ spec, scene, hello, onTool, tab, onTab, layerId, onPickLayer, onSelectLayer, localMs, missing, tabMark, log = [], lang, voicePick = null, hiddenLayers, onToggleLayer, render = null }: Props): React.ReactElement {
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
  const viewers = hello?.viewers ?? {};
  const sceneEngines = [...new Set(scene.layers.flatMap((l) => (l.generator ? [l.generator] : [])))];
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
        {sceneEngines.some((g) => viewers[g]) || scene.layers.some(isEngineLayer) ? (
          <div className="ih-viewers" data-testid="scene-viewers">
            <ViewerButtons generators={sceneEngines} viewers={viewers} scene={scene} />
            {scene.layers.some(isEngineLayer) ? <RenderScene key={scene.id} scene={scene} progress={render} onTool={onTool} /> : null}
          </div>
        ) : null}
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
      {tab === 'layers' ? <LayersTab spec={spec} scene={scene} hello={hello} layerId={layerId} localMs={localMs} onPickLayer={onPickLayer} onTool={onTool} hiddenLayers={hiddenLayers} onToggleLayer={onToggleLayer} /> : null}
      {tab === 'artifacts' ? (
        <ArtifactsTab spec={spec} scene={scene} engines={engines} viewers={viewers} missing={missing} onSelectLayer={onSelectLayer ?? onPickLayer} onPickLayer={onPickLayer} onTool={onTool} />
      ) : null}
      {tab === 'neural' ? <NeuralTab scene={scene} log={log} onTool={onTool} /> : null}
      {tab === 'camera' ? <CameraTab scene={scene} localMs={localMs} onTool={onTool} /> : null}
      {tab === 'narration' ? <NarrationTab key={scene.id} spec={spec} scene={scene} lang={lang ?? spec.languages[0] ?? 'en'} log={log} pick={voicePick} onTool={onTool} /> : null}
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
