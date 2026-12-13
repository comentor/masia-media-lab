import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK, isLook, LOOKS, parseLook } from '../src/look.mjs';

describe('look: the names of the looks, and how a command line or a URL says one', () => {
  it('has the film\'s look first, and the vacuum look', () => {
    expect([...LOOKS]).toEqual(['default', 'vacuum']);
    expect(DEFAULT_LOOK).toBe('default');
  });

  it('parseLook takes exactly the names and throws on anything else, naming the flag', () => {
    expect(parseLook('default')).toBe('default');
    expect(parseLook('vacuum')).toBe('vacuum');
    for (const bad of ['', 'Vacuum', ' vacuum', 'night', undefined, null, 1]) {
      expect(() => parseLook(bad), String(bad)).toThrow(/--look wants default or vacuum/);
    }
  });

  it('isLook is the viewer\'s question: a name, or not (the page then keeps the default)', () => {
    expect(isLook('vacuum')).toBe(true);
    expect(isLook('default')).toBe(true);
    expect(isLook('toString')).toBe(false);
    expect(isLook(null)).toBe(false);
  });
});
