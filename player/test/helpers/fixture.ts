import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FilmSpec } from '../../src/types.ts';

export const loadMini = (): FilmSpec =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/mini.json'), 'utf8')) as FilmSpec;
