/**
 * The params of every procedural generator as a zod schema: what an edit of a layer's params is checked against, what the editor
 * draws a field for and what a model is shown.
 *
 * Two sources, one lookup (`engineParams`):
 *  - a scene engine (a package of its own: `sphere`, `island`, `pickup`, ...) registers the zod schema of ALL its params with
 *    `registerEngineParams`, each param with the value the film uses as its default;
 *  - the generators whose params the spec lists itself (`GENERATOR_DEFS`, `city` among them) are turned into the same kind of
 *    schema on first use, so their one home stays that table.
 * A registered schema wins over the table. A generator with neither (an engine whose package is not loaded) takes any number,
 * string or boolean, unchecked: the answer of an edit says so.
 *
 * A param that names one of the scene's artifacts is marked with `artifactParam()`: `validate` refuses a value that names no
 * artifact of the scene, and the artifact list says which layer uses which artifact. The files an engine reads without a param
 * (the data files of its package, a picture one of them names) it declares with `registerEngineReads`, by artifact id.
 */
import { z } from 'zod';
import { GENERATOR_DEFS, RESERVED_PARAMS, crossParamProblems, isGeneratorId, paramProblem, type ParamDef, type ParamValue } from './generators.ts';
import type { ArtifactKind, GeneratorId, Scene } from './schema.ts';

/** The schema of a generator's params: a flat object of numbers, strings and booleans, every field with the film's default. */
export type EngineParamsSchema = z.ZodObject;

const registered = new Map<GeneratorId, EngineParamsSchema>();
const fromTable = new Map<GeneratorId, EngineParamsSchema>();
const declaredReads = new Map<GeneratorId, readonly string[]>();

/** The marker `artifactParam` puts on a field: true, or the artifact kinds it accepts. */
type ArtifactMarker = true | readonly ArtifactKind[];

/**
 * A param that names an artifact of the scene by its id. `kinds` limits which kinds it may name. An empty string means "none".
 * Add `.default('<artifact id>')` for the film's default.
 */
export function artifactParam(kinds?: ArtifactKind | readonly ArtifactKind[]): z.ZodString {
  const marker: ArtifactMarker = kinds === undefined ? true : typeof kinds === 'string' ? [kinds] : kinds;
  return z.string().meta({ artifact: marker });
}

/** The optional `title`, `unit` and `group` of a param, as zod metadata (a JSON Schema carries them to an editor). */
export function paramLabels(def: Pick<ParamDef, 'title' | 'unit' | 'group'>): { title?: string; unit?: string; group?: string } {
  return {
    ...(def.title !== undefined ? { title: def.title } : {}),
    ...(def.unit !== undefined ? { unit: def.unit } : {}),
    ...(def.group !== undefined ? { group: def.group } : {}),
  };
}

function paramDefSchema(def: ParamDef): z.ZodType {
  const field = (() => {
    if (def.type === 'number') {
      let n = z.number();
      if (def.integer) n = n.int();
      if (def.min !== undefined) n = n.min(def.min);
      if (def.max !== undefined) n = n.max(def.max);
      return n.default(def.default as number).describe(def.doc);
    }
    if (def.type === 'boolean') return z.boolean().default(def.default as boolean).describe(def.doc);
    return z.string().default(def.default as string).describe(def.doc);
  })();
  const labels = { ...paramLabels(def), ...(def.artifact ? { artifact: def.artifact } : {}) };
  return Object.keys(labels).length > 0 ? field.meta(labels) : field;
}

/** A `GENERATOR_DEFS` param table as a zod schema (the reserved `timeOffsetMs` is not part of it). */
export function paramTableSchema(params: Record<string, ParamDef>): EngineParamsSchema {
  return z.object(Object.fromEntries(Object.entries(params).map(([name, def]) => [name, paramDefSchema(def)])));
}

/**
 * Register the params of a scene engine. Every field must have a default (the film's value) and every default must be a number,
 * a string or a boolean, because `Layer.params` is flat. Returns the function that takes the registration back (for tests).
 */
export function registerEngineParams(id: GeneratorId, schema: EngineParamsSchema): () => void {
  if (!isGeneratorId(id)) throw new Error(`"${id}" is not a generator id; add it to GENERATORS first.`);
  const defaults = schema.safeParse({});
  if (!defaults.success) {
    throw new Error(`The params of "${id}" need a default for every field: ${defaults.error.issues.map((i) => i.path.join('.') || '(object)').join(', ')}.`);
  }
  for (const [name, value] of Object.entries(defaults.data as Record<string, unknown>)) {
    if (!['number', 'string', 'boolean'].includes(typeof value)) throw new Error(`Param "${name}" of "${id}" defaults to a ${typeof value}; layer params are numbers, strings and booleans.`);
  }
  if (Object.hasOwn(schema.shape, 'timeOffsetMs')) throw new Error(`"timeOffsetMs" is reserved for every generator; "${id}" may not define it.`);
  const before = registered.get(id);
  registered.set(id, schema);
  return () => {
    if (registered.get(id) !== schema) return;
    if (before) registered.set(id, before);
    else registered.delete(id);
  };
}

/**
 * Declare the artifacts an engine reads by itself, by id: the files no param names, which the engine is handed whole (the data files
 * of its package, `kind: 'data'` in its artifacts.json) or finds through one of them (the glyph atlas a glyph map names). In a scene,
 * an artifact with one of these ids counts as used by each layer of the engine (`artifactUsers`), so it is not offered for detaching.
 * A later call replaces the list. Returns the function that takes the declaration back (for tests).
 */
export function registerEngineReads(id: GeneratorId, artifactIds: readonly string[]): () => void {
  if (!isGeneratorId(id)) throw new Error(`"${id}" is not a generator id; add it to GENERATORS first.`);
  const before = declaredReads.get(id);
  const list = Object.freeze([...artifactIds]);
  declaredReads.set(id, list);
  return () => {
    if (declaredReads.get(id) !== list) return;
    if (before) declaredReads.set(id, before);
    else declaredReads.delete(id);
  };
}

/** The artifact ids engine `id` declared it reads by itself (`registerEngineReads`); none when it declared nothing. */
export function engineReads(id: string): readonly string[] {
  return isGeneratorId(id) ? (declaredReads.get(id) ?? []) : [];
}

/** The params schema of a generator: the registered one, else the one made from `GENERATOR_DEFS`, else undefined. */
export function engineParams(id: string): EngineParamsSchema | undefined {
  if (!isGeneratorId(id)) return undefined;
  const own = registered.get(id);
  if (own) return own;
  if (Object.keys(GENERATOR_DEFS[id].params).length === 0) return undefined;
  let made = fromTable.get(id);
  if (!made) {
    made = paramTableSchema(GENERATOR_DEFS[id].params);
    fromTable.set(id, made);
  }
  return made;
}

/** Whether the params of `id` come from a registered engine schema (true), the spec's own table ('table') or nowhere (false). */
export function engineParamsSource(id: string): 'registered' | 'table' | 'none' {
  if (!isGeneratorId(id)) return 'none';
  if (registered.has(id)) return 'registered';
  return Object.keys(GENERATOR_DEFS[id].params).length > 0 ? 'table' : 'none';
}

/** The ids that have a params schema, either source. */
export function engineIds(): GeneratorId[] {
  return (Object.keys(GENERATOR_DEFS) as GeneratorId[]).filter((id) => engineParams(id) !== undefined);
}

/**
 * JSON Schema of a generator's params (with the reserved `timeOffsetMs`), for an editor's fields and a model's eyes; null without one.
 * It carries what the engine declared it reads by itself as `reads` (artifact ids), for a page that registers no engine.
 */
export function engineParamsJsonSchema(id: string): Record<string, unknown> | null {
  const schema = engineParams(id);
  if (!schema) return null;
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  delete json['$schema'];
  const props = { ...((json['properties'] as Record<string, unknown> | undefined) ?? {}) };
  const reserved = RESERVED_PARAMS['timeOffsetMs']!;
  props['timeOffsetMs'] = { type: 'integer', minimum: reserved.min, default: reserved.default, description: reserved.doc, ...paramLabels(reserved) };
  const reads = engineReads(id);
  return { ...json, properties: props, ...(reads.length > 0 ? { reads: [...reads] } : {}) };
}

const markerOf = (field: z.ZodType | undefined): ArtifactMarker | undefined => {
  let at: z.ZodType | undefined = field;
  for (let depth = 0; at && depth < 4; depth += 1) {
    const meta = at.meta() as { artifact?: ArtifactMarker } | undefined;
    if (meta?.artifact !== undefined) return meta.artifact;
    const inner = (at as unknown as { def?: { innerType?: z.ZodType } }).def?.innerType;
    at = inner;
  }
  return undefined;
};

/** Params of `id` that name an artifact, with the kinds each accepts (true = any kind). */
export function artifactParamNames(id: string): Map<string, ArtifactMarker> {
  const out = new Map<string, ArtifactMarker>();
  const schema = engineParams(id);
  if (!schema) return out;
  for (const [name, field] of Object.entries(schema.shape)) {
    const marker = markerOf(field as z.ZodType);
    if (marker !== undefined) out.set(name, marker);
  }
  return out;
}

/** Params with every default filled in (and the reserved `timeOffsetMs`); a value the schema refuses falls back to its default. */
export function resolveEngineParams(id: string, params: Record<string, ParamValue> | undefined): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  const schema = engineParams(id);
  if (schema) {
    for (const [name, field] of Object.entries(schema.shape)) {
      const given = (field as z.ZodType).safeParse(params?.[name]);
      out[name] = (given.success ? given.data : (field as z.ZodType).parse(undefined)) as ParamValue;
    }
  } else {
    for (const [name, value] of Object.entries(params ?? {})) out[name] = value;
  }
  const offset = params?.['timeOffsetMs'];
  out['timeOffsetMs'] = typeof offset === 'number' ? offset : (RESERVED_PARAMS['timeOffsetMs']!.default as number);
  return out;
}

export interface ParamProblem {
  severity: 'error' | 'warning';
  message: string;
}

/** What is wrong with one param value of a generator, or null. A generator without a schema takes any value (the type is the layer's). */
export function engineParamProblem(id: GeneratorId, name: string, value: unknown): ParamProblem | null {
  const source = engineParamsSource(id);
  if (source !== 'registered' || name === 'timeOffsetMs') {
    if (source === 'none' && name !== 'timeOffsetMs') return null;
    return paramProblem(id, name, value);
  }
  const field = engineParams(id)!.shape[name] as z.ZodType | undefined;
  if (!field) return { severity: 'warning', message: `engine "${id}" has no param "${name}" (it will be ignored)` };
  const r = field.safeParse(value);
  if (r.success) return null;
  return { severity: 'error', message: `param "${name}" of "${id}": ${r.error.issues.map((i) => issueText(i, field, value)).join('; ')}` };
}

/** A pattern written for six hex digits after a `#` (`#[0-9a-fA-F]{6}` and its spellings): a colour. */
const COLOUR_PATTERN = /#\[[0-9a-fA-F-]+\]\{6\}/;

/**
 * One issue of a param's schema in words a person reads. zod's own words are kept, except for a pattern that brought none: zod
 * names it by its regex (`Invalid string: must match pattern /^(#[0-9a-fA-F]{6})?$/`), which tells a person nothing. A colour
 * pattern is named as a colour; any other one by the param's own description, else in a plain sentence.
 */
function issueText(issue: z.core.$ZodIssue, field: z.ZodType, value: unknown): string {
  if (issue.code !== 'invalid_format' || issue.format !== 'regex' || !issue.message.startsWith('Invalid string: must match pattern')) return issue.message;
  const shown = JSON.stringify(value);
  if (COLOUR_PATTERN.test(issue.pattern ?? '')) {
    return `${shown} is not a colour: write it #rrggbb (six hex digits)${field.safeParse('').success ? ', or leave it empty' : ''}`;
  }
  const doc = field.description;
  return doc ? `${shown} is not in the form this param takes (${doc})` : `${shown} is not in the form this param takes`;
}

/** Rules across a generator's params: the spec's own (city) and the refinements of a registered engine schema. */
export function engineCrossProblems(id: GeneratorId, params: Record<string, ParamValue> | undefined, windowMs?: number): ParamProblem[] {
  const source = engineParamsSource(id);
  if (source !== 'registered') return crossParamProblems(id, params, windowMs);
  const resolved = resolveEngineParams(id, params);
  delete resolved['timeOffsetMs'];
  const r = engineParams(id)!.safeParse(resolved);
  if (r.success) return [];
  return r.error.issues.filter((i) => i.path.length === 0).map((i) => ({ severity: 'error' as const, message: `${id} params: ${i.message}` }));
}

/** Artifact ids a layer of the scene names in its params: explicit values, and the defaults of its artifact params. */
export function layerArtifactRefs(layer: Scene['layers'][number], artifactIds: ReadonlySet<string>): { param: string; artifactId: string; explicit: boolean }[] {
  const out: { param: string; artifactId: string; explicit: boolean }[] = [];
  const named = layer.kind === 'procedural' && layer.generator ? artifactParamNames(layer.generator) : new Map<string, ArtifactMarker>();
  for (const [param, value] of Object.entries(layer.params ?? {})) {
    if (typeof value === 'string' && (artifactIds.has(value) || (named.has(param) && value !== ''))) out.push({ param, artifactId: value, explicit: true });
  }
  if (layer.kind === 'procedural' && layer.generator) {
    const schema = engineParams(layer.generator);
    for (const param of named.keys()) {
      if (layer.params?.[param] !== undefined || !schema) continue;
      const fallback = (schema.shape[param] as z.ZodType).safeParse(undefined);
      if (fallback.success && typeof fallback.data === 'string' && artifactIds.has(fallback.data)) out.push({ param, artifactId: fallback.data, explicit: false });
    }
  }
  return out;
}

/**
 * The named moments of an engine layer, ms of ENGINE time (the time the engine draws; layer-local time plus `timeOffsetMs`): when a
 * door shuts, when the fly-out begins. A sound effect anchors on one by name (`Sfx.anchor`), so it follows the moment when the params
 * move it. Pure, like the frame: params and the layer's length in, times out.
 */
export type EngineEvents = (params: Record<string, ParamValue>, windowMs: number) => Record<string, number>;

const eventTables = new Map<GeneratorId, EngineEvents>();

/** Register the named moments of an engine. Returns the function that takes the registration back (for tests). */
export function registerEngineEvents(id: GeneratorId, events: EngineEvents): () => void {
  if (!isGeneratorId(id)) throw new Error(`"${id}" is not a generator id; add it to GENERATORS first.`);
  const before = eventTables.get(id);
  eventTables.set(id, events);
  return () => {
    if (eventTables.get(id) !== events) return;
    if (before) eventTables.set(id, before);
    else eventTables.delete(id);
  };
}

/**
 * The named moments of one layer in LAYER time (ms after the layer starts): the engine's own times less the layer's `timeOffsetMs`,
 * kept only when they fall inside the layer. Null when the layer is not an engine layer or its engine registered no events.
 */
export function layerEvents(layer: Scene['layers'][number]): Record<string, number> | null {
  if (layer.kind !== 'procedural' || !layer.generator || !isGeneratorId(layer.generator)) return null;
  const table = eventTables.get(layer.generator);
  if (!table) return null;
  const params = resolveEngineParams(layer.generator, layer.params);
  const offset = typeof params['timeOffsetMs'] === 'number' ? params['timeOffsetMs'] : 0;
  const windowMs = layer.endMs - layer.startMs;
  const out: Record<string, number> = {};
  for (const [name, at] of Object.entries(table(params, windowMs + offset))) {
    const local = Math.round(at - offset);
    if (Number.isFinite(local) && local >= 0 && local < windowMs) out[name] = local;
  }
  return out;
}
