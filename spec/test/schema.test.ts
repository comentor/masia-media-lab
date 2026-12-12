import { describe, expect, it } from 'vitest';
import { FilmSpecSchema, emptyFilm, parseFilmSpec, sha256Hex, stableJson, validate, hasErrors } from '../src/index.ts';
import { loadExample } from './helpers.ts';

describe('schema', () => {
  it('round-trips the short example through JSON unchanged', () => {
    const spec = loadExample('lore-short');
    const again = FilmSpecSchema.parse(JSON.parse(JSON.stringify(spec)));
    expect(again).toEqual(spec);
    expect(stableJson(again)).toBe(stableJson(spec));
  });

  it('accepts an empty film and fills nothing implicitly', () => {
    const film = emptyFilm({ title: 'x' });
    expect(FilmSpecSchema.parse(film)).toEqual(film);
    expect(validate(film).filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('drops unknown keys (a newer writer must not break this reader)', () => {
    const film = { ...emptyFilm({ title: 'x' }), futureField: { a: 1 } };
    const r = parseFilmSpec(film);
    expect(r.ok).toBe(true);
    if (r.ok) expect('futureField' in r.spec).toBe(false);
  });

  it('reports structural errors as kind "schema" with a path', () => {
    const bad = { ...emptyFilm({ title: 'x' }), fps: 24 };
    const problems = validate(bad);
    expect(hasErrors(problems)).toBe(true);
    expect(problems[0]).toMatchObject({ kind: 'schema', severity: 'error', path: 'fps' });
  });

  it('rejects ids and language tags that would break addressing', () => {
    const spec = loadExample('lore-short');
    const bad = structuredClone(spec);
    bad.scenes[0]!.id = 'has space';
    expect(validate(bad).some((p) => p.kind === 'schema' && p.path === 'scenes[0].id')).toBe(true);
  });
});

describe('hash', () => {
  it('sha256 matches published test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });
  it('stableJson ignores key order', () => {
    expect(stableJson({ b: 1, a: { d: 2, c: 3 } })).toBe(stableJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
  it('stableJson keeps a member that is named __proto__ (and tells two such objects apart)', () => {
    const one = JSON.parse('{"__proto__":{"a":1},"b":2}') as unknown;
    const two = JSON.parse('{"__proto__":{"a":2},"b":2}') as unknown;
    expect(stableJson(one)).toBe('{"__proto__":{"a":1},"b":2}');
    expect(stableJson(one)).not.toBe(stableJson(two));
  });
});
