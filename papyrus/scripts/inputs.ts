/** The package's media read from disk as `PapyrusInputs` (node only: frames, tests, previews). */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { decodePng } from '@masia-media-lab/gen';
import type { PapyrusInputs } from '../src/scene.ts';

export const PKG = resolve(import.meta.dirname, '..');
export const media = (f: string): string => join(PKG, 'media', f);
const png = (f: string) => decodePng(new Uint8Array(readFileSync(media(f))));
const json = (f: string): unknown => JSON.parse(readFileSync(media(f), 'utf8'));

export function loadInputs(): PapyrusInputs {
  return {
    images: { 'start-frame': png('start-frame.png'), background: png('background.png'), sheet: png('sheet.png'), 'glyph-atlas': png('glyph-atlas.png') },
    json: { glyphs: json('glyphs.json'), 'words-en': json('words-en.json'), 'words-uk': json('words-uk.json'), 'words-de': json('words-de.json'), texts: json('texts.json') },
    bytes: { 'stone-geometry': new Uint8Array(readFileSync(media('teyahedron12-lo.glb'))) },
  };
}
