import { describe, expect, it } from 'vitest';
import { brief, diffJson, formatChange } from '../src/diff.ts';

describe('diffJson', () => {
  it('reports nothing for equal documents', () => {
    expect(diffJson({ a: 1, b: [1, 2] }, { a: 1, b: [1, 2] })).toEqual({ changes: [], truncated: 0 });
  });

  it('names changed fields by path', () => {
    const { changes } = diffJson({ scenes: [{ id: 's01', durMs: 100 }] }, { scenes: [{ id: 's01', durMs: 250 }] });
    expect(changes).toEqual([{ path: 'scenes[s01].durMs', op: 'set', before: 100, after: 250 }]);
  });

  it('compares arrays of id-carrying objects by id: a move is one reorder, not a rewrite', () => {
    const a = { scenes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    const b = { scenes: [{ id: 'c' }, { id: 'a' }, { id: 'b' }] };
    expect(diffJson(a, b).changes).toEqual([{ path: 'scenes', op: 'reorder', before: ['a', 'b', 'c'], after: ['c', 'a', 'b'] }]);
  });

  it('reports additions and removals by id', () => {
    const { changes } = diffJson({ scenes: [{ id: 'a' }, { id: 'b' }] }, { scenes: [{ id: 'a' }, { id: 'n' }] });
    expect(changes.map((c) => `${c.op} ${c.path}`).sort()).toEqual(['add scenes[n]', 'remove scenes[b]']);
  });

  it('falls back to index paths for arrays without ids', () => {
    const { changes } = diffJson({ keys: [1, 2, 3] }, { keys: [1, 9] });
    expect(changes.map((c) => `${c.op} ${c.path}`)).toEqual(['set keys[1]', 'remove keys[2]']);
  });

  it('reports added and removed keys', () => {
    const { changes } = diffJson({ a: 1 }, { b: 2 });
    expect(changes.map((c) => `${c.op} ${c.path}`).sort()).toEqual(['add b', 'remove a']);
  });

  it('caps the list and says how many were dropped', () => {
    const before = { list: Array.from({ length: 200 }, (_, i) => i) };
    const after = { list: Array.from({ length: 200 }, (_, i) => i + 1) };
    const out = diffJson(before, after);
    expect(out.changes).toHaveLength(80);
    expect(out.truncated).toBe(120);
  });
});

describe('brief and formatChange', () => {
  it('shortens long strings and big values', () => {
    expect(String(brief('x'.repeat(500))).length).toBeLessThan(130);
    expect(brief(Array.from({ length: 300 }, (_, i) => i))).toBe('[300 items]');
    expect(brief(5)).toBe(5);
  });

  it('prints one readable line per change', () => {
    expect(formatChange({ path: 'a.b', op: 'set', before: 1, after: 2 })).toBe('a.b: 1 -> 2');
    expect(formatChange({ path: 'a', op: 'reorder', before: ['x', 'y'], after: ['y', 'x'] })).toBe('a order: x,y -> y,x');
    expect(formatChange({ path: 'a', op: 'remove', before: 1 })).toBe('- a');
  });
});
