import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { filmParams, SKIN_IDS } from '../src/params';
import { bundlePage, openSession, skinDataUrl, type Session } from '../src/session';
import { renderReady, whyNoBrowser } from './render-env';

/**
 * Frames drawn in headless Chromium on software GL, the way `pnpm render` draws them. A frame is a function of its params and its
 * second: the same second twice, and again in a fresh browser, gives the same PNG bytes; a new skin changes the bytes and not the
 * geometry. Skips without a Chromium, unless MML_REQUIRE_RENDER is set (see render-env.ts).
 */
const ready = renderReady(await whyNoBrowser());
const W = 320;
const H = 180;
const S04 = filmParams('s04');

describe.skipIf(!ready)('render: the same second gives the same bytes', () => {
  let code: string;
  let a: Session;
  beforeAll(async () => {
    code = await bundlePage();
    a = await openSession({ width: W, height: H, params: S04, code });
  });
  afterAll(async () => { await a?.close(); });

  it('the same t twice in one browser, and again in a fresh one, gives the same PNG bytes', async () => {
    const times = [0, 4.2, 9.5, 15];
    const first = [];
    for (const t of times) first.push(await a.frame(t));
    for (const [i, t] of times.entries()) expect((await a.frame(t)).sha).toBe(first[i]!.sha);
    const b = await openSession({ width: W, height: H, params: S04, code });
    try {
      for (const [i, t] of [...times.entries()].reverse()) expect((await b.frame(t)).sha, `t=${t}`).toBe(first[i]!.sha);
    } finally {
      await b.close();
    }
    expect(new Set(first.map((f) => f.sha)).size).toBe(times.length);
    for (const f of first) expect(f.randomReads).toBe(0);
  });

  it('a skin swap changes the frame and leaves the geometry hash as it was', async () => {
    const film = await a.frame(6);
    await a.setSkin(skinDataUrl(SKIN_IDS.contrast));
    const contrast = await a.frame(6);
    await a.setSkin(skinDataUrl(SKIN_IDS.film));
    const back = await a.frame(6);
    expect(contrast.sha).not.toBe(film.sha);
    expect(contrast.geometryHash).toBe(film.geometryHash);
    expect(back.sha).toBe(film.sha);
  });

  it('the nest open changes the geometry hash; the skin never does', async () => {
    const closed = await a.frame(0);
    const open = await a.frame(9.5);
    expect(open.geometryHash).not.toBe(closed.geometryHash);
  });
});
