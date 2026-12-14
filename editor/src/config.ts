/** Where the working copy of the film lives, and how a process finds it. One answer for the MCP server, the web server and the scripts. */
import type { FilmSpec } from '@masia-media-lab/spec';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { footageFilm, type Cue, type FootageRung } from './footage';
import { JsonFileStore } from '@masia-media-lab/studio-tools/json-file-store';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireFromHere = createRequire(import.meta.url);

/** The films the editor can start from: the spec package's own examples (the same cuts the player and the exporter use). */
export const DEMOS = {
  /** Four scenes, 29 s, no stills, no footage: the quick one. */
  'lore-short': '@masia-media-lab/spec/examples/lore-short.json',
  /** Twelve scenes, 4:28: the full lore film. With the published cut reachable each scene plays its real picture and voice, otherwise one still each. */
  'lore-12': '@masia-media-lab/spec/examples/lore-12.json',
  /** Three scenes, 20.5 s, drawn entirely by the engine; its only media are a voiceover and two effects (840 KB) beside it, so it starts instantly and works offline. */
  'hello-film': '../../examples/hello-film/hello-film.json',
} as const;
export type DemoName = keyof typeof DEMOS;

/** The published cut to put under a demo: its sidecar and the picture rung the film points at. */
export interface FootageChoice {
  cue: Cue;
  rung?: FootageRung;
}
/** The film `pnpm dev` opens on: the full one, with its footage. */
export const DEFAULT_DEMO: DemoName = 'lore-12';

/**
 * One-click prompts per film, each one tried against the real film with Claude Code before it was listed. They are the
 * first thing the prompt box offers, so they are the three edits that show the most in the shortest time. They are clicked
 * in any order, so none may lean on a scene another one makes: after the split there are two button scenes, and "right
 * after the button scene" made the model ask which one.
 */
export const DEMO_PROMPTS: Readonly<Record<DemoName, readonly string[]>> = {
  'lore-short': ['Park the last scene.', 'Move the second scene to the end.', 'Split the Left turns scene before its second sentence.'],
  'lore-12': [
    'Split the button scene before the sentence "I just needed to hit it".',
    'Move the Masia City scene to right before the Missing pieces scene.',
    'Park the Human chaos scene and tell me how long the film is now.',
  ],
  'hello-film': ['Swap the Sunrise and Morning scenes.', 'Park the Before sunrise scene.', 'Give the Morning scene two more seconds.'],
};

export function isDemoName(name: string): name is DemoName {
  return Object.hasOwn(DEMOS, name);
}

/** `--demo <name>` wins, then MML_EDITOR_DEMO, then the full film. An unknown name is an error, not a silent default. */
export function resolveDemo(argv: readonly string[], env: NodeJS.ProcessEnv): DemoName {
  const at = argv.indexOf('--demo');
  const name = (at >= 0 ? argv[at + 1] : undefined) ?? env['MML_EDITOR_DEMO'] ?? DEFAULT_DEMO;
  if (!isDemoName(name)) throw new Error(`Unknown demo film "${name}". Available: ${Object.keys(DEMOS).join(', ')}.`);
  return name;
}

/**
 * `--spec <file>` wins, then MML_FILM_SPEC, then the working copy of the chosen demo, `.work/<name>/film.json`
 * (so two demos never share a file). A relative path is read from the folder the command was run in: pnpm's INIT_CWD, since
 * `pnpm dev` runs the editor inside `editor/`, else the process's own.
 */
export function resolveSpecPath(argv: readonly string[], env: NodeJS.ProcessEnv): string {
  const chosen = chosenSpec(argv, env);
  if (chosen) return resolve(env['INIT_CWD'] || process.cwd(), chosen);
  return resolve(PACKAGE_DIR, '.work', resolveDemo(argv, env), 'film.json');
}

/** The film file the person asked for with `--spec` or MML_FILM_SPEC, if they did. */
function chosenSpec(argv: readonly string[], env: NodeJS.ProcessEnv): string | undefined {
  const at = argv.indexOf('--spec');
  const fromArg = at >= 0 ? argv[at + 1] : undefined;
  return (fromArg ?? env['MML_FILM_SPEC']) || undefined;
}

/**
 * Whether the film file is the editor's own demo working copy, the one "reset demo" may put the demo back over. A film the person
 * chose with `--spec` or MML_FILM_SPEC is theirs: the editor never replaces it.
 */
export function isDemoWorkingCopy(argv: readonly string[], env: NodeJS.ProcessEnv): boolean {
  return chosenSpec(argv, env) === undefined;
}

/**
 * The film a demo starts as, ready to be written at `target`. The page serves media only from the film file's own folder,
 * so the stills and the files an example points at (relative paths that climb out of the examples folder: `src`, and the
 * waveform `peaks` of an audio artifact) are copied to
 * `<target folder>/media/` and the returned film refers to them there. A film without relative media comes back untouched.
 * With `footage` each scene plays its segment of the published cut instead of the still (see footage.ts); a film that does
 * not line up with the cut stays as stills.
 */
export async function demoSpec(demo: DemoName, target: string, footage: FootageChoice | null = null): Promise<FilmSpec> {
  const source = requireFromHere.resolve(DEMOS[demo]);
  const film = await demoSource(demo);
  const wanted = new Set<string>();
  collectRelativeSources(film, wanted);
  if (wanted.size === 0) return film;
  const mediaDir = join(dirname(target), 'media');
  await mkdir(mediaDir, { recursive: true });
  const moved = new Map<string, string>();
  const taken = new Set<string>();
  for (const original of wanted) {
    const name = mediaName(original, taken);
    taken.add(name);
    await copyFile(resolve(dirname(source), original), join(mediaDir, name));
    moved.set(original, `media/${name}`);
  }
  localizeSources(film, moved);
  if (footage) {
    const made = footageFilm(film, footage.cue, footage.rung);
    if (made.ok) return made.spec;
  }
  return film;
}

/** A demo film as its example file has it: the film its working copy is opened from, and what a param reset puts back. */
export async function demoSource(demo: DemoName): Promise<FilmSpec> {
  return JSON.parse(await readFile(requireFromHere.resolve(DEMOS[demo]), 'utf8')) as FilmSpec;
}

/** Write the working copy of a demo film at `target` (see {@link demoSpec}). */
export async function seedDemo(demo: DemoName, target: string, footage: FootageChoice | null = null): Promise<void> {
  const film = await demoSpec(demo, target, footage);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(film, null, 2)}\n`);
}

/**
 * The file name a copied source gets in `media/`: its own name, or, when another source already has that name (two engines'
 * `words-en.json`), its path without the climb, joined with dashes (`comic-flip-media-words-en.json`).
 */
export function mediaName(original: string, taken: ReadonlySet<string>): string {
  const name = basename(original);
  if (!taken.has(name)) return name;
  const long = original.replace(/^(\.\.?\/)+/, '').replace(/[\\/]+/g, '-');
  if (!taken.has(long)) return long;
  for (let k = 2; ; k += 1) if (!taken.has(`${k}-${long}`)) return `${k}-${long}`;
}

/** The keys whose string value names a file of the film: a layer's or an artifact's `src`, an audio artifact's `peaks`. */
const MEDIA_KEYS: ReadonlySet<string> = new Set(['src', 'peaks']);

function isRelativeMedia(src: string): boolean {
  return !isAbsolute(src) && !/^[a-z][a-z0-9+.-]*:/i.test(src);
}

function collectRelativeSources(node: unknown, into: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectRelativeSources(item, into);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (MEDIA_KEYS.has(key) && typeof value === 'string') {
        if (isRelativeMedia(value)) into.add(value);
      } else collectRelativeSources(value, into);
    }
  }
}

function localizeSources(node: unknown, map: ReadonlyMap<string, string>): void {
  if (Array.isArray(node)) {
    for (const item of node) localizeSources(item, map);
  } else if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    for (const [key, value] of Object.entries(record)) {
      if (MEDIA_KEYS.has(key) && typeof value === 'string') record[key] = map.get(value) ?? value;
      else localizeSources(value, map);
    }
  }
}

/** Why a film file the person chose cannot be opened: it is not there. The editor makes no film in its place. */
export class NoFilmFileError extends Error {
  constructor(readonly path: string) {
    super(
      `No film file at ${path}. --spec (or MML_FILM_SPEC) opens a film that exists, and a relative path is read from the folder ` +
        'the command was run in. Give the path of a film file, write one first (see docs/making-a-film.md), or leave --spec out ' +
        "to work on the demo's own copy.",
    );
    this.name = 'NoFilmFileError';
  }
}

/**
 * Open the store. On the demo's own working copy (`seed`, the default) a missing film is seeded from the demo; an existing one is
 * never touched. A film file the person chose (`seed: false`) has to exist: a missing one is refused with {@link NoFilmFileError}.
 */
export async function openStore(
  path: string,
  demo: DemoName = DEFAULT_DEMO,
  footage: FootageChoice | null = null,
  opts: { seed?: boolean } = {},
): Promise<JsonFileStore> {
  const store = new JsonFileStore(path);
  if (!(await store.exists())) {
    if (opts.seed === false) throw new NoFilmFileError(path);
    await seedDemo(demo, path, footage);
  }
  return store;
}
