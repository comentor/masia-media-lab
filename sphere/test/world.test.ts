import { build } from 'esbuild';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { SOFTWARE_GL } from '@masia-media-lab/city/gl-flags';
import { filmParams, SKIN_IDS } from '../src/params';
import { openSession, sha256, skinDataUrl } from '../src/session';
import { renderReady, whyNoBrowser } from './render-env';

/**
 * The film world against the render: a layer's params and skin handed to `sphereWorld.shot` give, for the same second, the PNG
 * bytes `pnpm render` writes. The world is bundled on its own (as a player would load it) and run on the same software GL.
 */
const ready = renderReady(await whyNoBrowser());
const W = 320;
const H = 180;

describe.skipIf(!ready)('world: a film layer draws the render\'s frame', () => {
  let browser: Browser;
  let code: string;
  beforeAll(async () => {
    const r = await build({
      stdin: {
        contents: `import { sphereWorld, loadSkinImage } from './world';
          window.__shot = async (params, skin, w, h, ts) => {
            const shot = sphereWorld.shot(params, skin ? await loadSkinImage(skin) : null, w, h);
            return ts.map((t) => shot.frame(t).toDataURL('image/png'));
          };`,
        resolveDir: join(import.meta.dirname, '../src'), loader: 'ts',
      },
      bundle: true, format: 'iife', target: 'chrome120', write: false, logLevel: 'silent',
    });
    code = (r.outputFiles[0] as { text: string }).text;
    browser = await chromium.launch({ args: SOFTWARE_GL });
  });
  afterAll(async () => { await browser?.close(); });

  it('the same params, skin and seconds give the same bytes as the render', async () => {
    const layer = { subject: 'capsule', heat: 0.5, roll: 0.8, rollRate: 1.5, slowmo: 1, skin: SKIN_IDS.contrast } as const;
    const times = [0, 2.5, 7];
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: code });
    const urls = await page.evaluate(([p, s, w, h, ts]) => (window as unknown as { __shot: (...a: unknown[]) => Promise<string[]> }).__shot(p, s, w, h, ts),
      [layer, skinDataUrl(SKIN_IDS.contrast), W, H, times] as const);
    const world = urls.map((u) => sha256(Buffer.from(u.slice(u.indexOf(',') + 1), 'base64')));

    const s = await openSession({ width: W, height: H, params: { ...filmParams('s04'), ...layer } });
    try {
      for (const [i, t] of times.entries()) expect(world[i], `t=${t}`).toBe((await s.frame(t)).sha);
    } finally {
      await s.close();
    }
  });
});
