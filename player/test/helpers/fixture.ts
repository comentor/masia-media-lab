import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readSpec } from '../../src/load.ts';
import type { FilmSpec } from '../../src/types.ts';

const read = (...parts: string[]): unknown => JSON.parse(readFileSync(resolve(import.meta.dirname, ...parts), 'utf8'));

/** Three scenes (dip 4000+500, crossfade 5000+600, cut 3000+400): starts 0, 4500, 10100; 13500 ms in all. Validated. */
export const loadMini = (): FilmSpec => structuredClone(readSpec(read('../fixtures/mini.json')).spec);

/** The shared example film from `spec/`: four scenes, about 30 s at 30 fps. Validated. */
export const loadLore = (): FilmSpec => structuredClone(readSpec(read('../../../spec/examples/lore-short.json')).spec);

/** The twelve-scene film, 1920x1080: its pictures are a separate branch's media, absent here, so they draw as placeholders. */
export const loadLore12 = (): FilmSpec => structuredClone(readSpec(read('../../../spec/examples/lore-12.json')).spec);
