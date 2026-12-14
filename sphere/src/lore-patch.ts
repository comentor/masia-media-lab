/**
 * The sphere layer's params for scenes 3 and 4 of the film, as a patch of `spec/examples/lore-12.json`: `lore-12.patch.json`
 * next to this package's README holds them, and they are `FILM_SCENES` (params.ts) and nothing else, so the two cannot drift.
 *
 *   pnpm --filter @masia-media-lab/sphere lore-patch                         (re)write lore-12.patch.json
 *   ... lore-patch -- --check                                                exit 1 when the file is not what FILM_SCENES gives
 *   ... lore-patch -- --apply <path to lore-12.json> [--second]              set the params of the sphere layer of s03 and s04
 *
 * `--apply` replaces the `params` of the layer with id `sphere` (generator `sphere`) in scenes s03 and s04 and leaves every other
 * byte of the film's structure as it was (the file is written back with its own indent). `--second` also turns the second home
 * sphere on in both scenes: the film shows none, so the patch itself leaves it off.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FILM_SCENES, SPHERE_GENERATOR, patchProblems, type FilmSceneId, type SphereParamsInput } from './params';

/** The scenes the patch sets. */
export const LORE_PATCH_SCENES = ['s03', 's04'] as const satisfies readonly FilmSceneId[];
/** The id of the sphere layer in the film's scenes. */
export const LORE_SPHERE_LAYER = 'sphere';
export const LORE_PATCH_FILE = join(import.meta.dirname, '..', 'lore-12.patch.json');

export interface LorePatch {
  readonly target: string;
  readonly layer: string;
  readonly generator: string;
  readonly note: string;
  readonly scenes: Readonly<Record<(typeof LORE_PATCH_SCENES)[number], SphereParamsInput>>;
}

/** The patch, built from `FILM_SCENES`. */
export function lorePatch(): LorePatch {
  return {
    target: 'spec/examples/lore-12.json',
    layer: LORE_SPHERE_LAYER,
    generator: SPHERE_GENERATOR,
    note: 'Replace the params of the layer with this id in each scene with the object below (sphere/src/lore-patch.ts --apply).',
    scenes: { s03: { ...FILM_SCENES.s03.params }, s04: { ...FILM_SCENES.s04.params } },
  };
}

/** The patch as the file holds it. */
export const lorePatchText = (): string => `${JSON.stringify(lorePatch(), null, 2)}\n`;

interface FilmLayer { id?: unknown; generator?: unknown; params?: unknown }
interface FilmScene { id?: unknown; layers?: unknown }

/**
 * The film with the patch applied (a new object; the input is not touched). Throws when a scene or its sphere layer is missing,
 * when the layer draws another generator, or when a value fails the schema.
 */
export function applyLorePatch(film: unknown, patch: LorePatch = lorePatch(), opts: { second?: boolean } = {}): unknown {
  const out = structuredClone(film) as { scenes?: unknown };
  if (!Array.isArray(out.scenes)) throw new Error('lore-patch: the film has no scenes array');
  for (const id of LORE_PATCH_SCENES) {
    const scene = (out.scenes as FilmScene[]).find((s) => s.id === id);
    if (!scene || !Array.isArray(scene.layers)) throw new Error(`lore-patch: the film has no scene ${id} with layers`);
    const layer = (scene.layers as FilmLayer[]).find((l) => l.id === patch.layer);
    if (!layer) throw new Error(`lore-patch: scene ${id} has no layer "${patch.layer}"`);
    if (layer.generator !== patch.generator) throw new Error(`lore-patch: layer "${patch.layer}" of ${id} draws "${String(layer.generator)}", not "${patch.generator}"`);
    const params = { ...patch.scenes[id], ...(opts.second ? { second: true } : {}) };
    const bad = patchProblems(params);
    if (bad.length) throw new Error(`lore-patch: ${id}: ${bad.join('; ')}`);
    layer.params = params;
  }
  return out;
}

/** JSON text in the style of `like`: its indent, and non-ASCII as \\u escapes when `like` has none raw. */
export function jsonLike(value: unknown, like: string): string {
  const text = JSON.stringify(value, null, indentOf(like));
  const ascii = !/[^\x00-\x7f]/.test(like) ? text.replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) : text;
  return like.endsWith('\n') ? `${ascii}\n` : ascii;
}

/** The indent a JSON file was written with (2 when it has none). */
export function indentOf(text: string): number | string {
  const m = /\n([ \t]+)"/.exec(text);
  if (!m) return 2;
  return m[1]!.startsWith('\t') ? '\t' : m[1]!.length;
}

function main(): void {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const at = args.indexOf('--apply');
  if (at >= 0) {
    const file = args[at + 1];
    if (!file || file.startsWith('--')) throw new Error('--apply takes the path of lore-12.json');
    const path = resolve(cwd, file);
    const text = readFileSync(path, 'utf8');
    const next = applyLorePatch(JSON.parse(text), lorePatch(), { second: args.includes('--second') });
    writeFileSync(path, jsonLike(next, text));
    console.log(`lore-patch: set the sphere layer of ${LORE_PATCH_SCENES.join(', ')} in ${path}${args.includes('--second') ? ' (second sphere on)' : ''}`);
    return;
  }
  const want = lorePatchText();
  if (args.includes('--check')) {
    let have = '';
    try { have = readFileSync(LORE_PATCH_FILE, 'utf8'); } catch { /* missing reads as stale */ }
    if (have !== want) { console.error(`lore-patch: ${LORE_PATCH_FILE} is not what FILM_SCENES gives; run pnpm lore-patch`); process.exit(1); }
    console.log('lore-patch: up to date');
    return;
  }
  writeFileSync(LORE_PATCH_FILE, want);
  console.log(`lore-patch: wrote ${LORE_PATCH_FILE}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
