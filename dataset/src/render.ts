/**
 * The node half of drawing a clip: headless Chromium on software GL (the bake's flags, `@masia-media-lab/city/gl-flags`),
 * the page bundled once, and one fresh page per clip, so a clip's bytes cannot depend on which clips were drawn before it.
 * The page's clock is installed and paused, as in the bake and the control packs, and stepped to each frame's time.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Browser } from 'playwright';
import { GPU_GL, SOFTWARE_GL } from '@masia-media-lab/city/gl-flags';
import { noNodeCrypto } from '@masia-media-lab/island/crypto-stub';
import type { PageConfig, PageFrame, PageInfo } from './page.ts';
import type { ClipCamera } from './path.ts';

declare global {
  interface Window {
    __mmlDataset: { init: (cfg: PageConfig) => PageInfo; frame: (i: number, t: number, cam: ClipCamera) => PageFrame };
  }
}

const here = dirname(fileURLToPath(import.meta.url));

export interface Renderer {
  /** Draw every camera of a clip, in order; `onFrame` gets each frame as soon as it is drawn. */
  readonly clip: (cfg: PageConfig, cameras: readonly ClipCamera[], fps: number, onFrame: (i: number, f: PageFrame) => void) => Promise<PageInfo>;
  /** The browser's version string, for the data card. */
  readonly version: string;
  readonly close: () => Promise<void>;
}

async function bundle(): Promise<string> {
  const r = await build({
    entryPoints: [join(here, 'page.ts')], bundle: true, format: 'iife', target: 'chrome120', write: false, minify: false,
    logLevel: 'silent', legalComments: 'none', plugins: [noNodeCrypto],
  });
  return (r.outputFiles[0] as { text: string }).text;
}

export async function openRenderer(opts: { readonly gpu?: boolean } = {}): Promise<Renderer> {
  const code = await bundle();
  const browser: Browser = await chromium.launch({ args: opts.gpu ? GPU_GL : SOFTWARE_GL });
  const clip: Renderer['clip'] = async (cfg, cameras, fps, onFrame) => {
    const page = await browser.newPage({ viewport: { width: cfg.width, height: cfg.height }, deviceScaleFactor: 1 });
    try {
      let failure: Error | null = null;
      page.on('pageerror', (e) => { failure = e; });
      await page.clock.install({ time: 0 });
      await page.clock.pauseAt(60_000);
      await page.setContent(`<!doctype html><html><body style="margin:0;background:#000"><canvas id="c" width="${cfg.width}" height="${cfg.height}"></canvas></body></html>`);
      await page.addScriptTag({ content: code });
      const info = await page.evaluate((c) => window.__mmlDataset.init(c), cfg);
      let clock = 0;
      for (let i = 0; i < cameras.length; i += 1) {
        const want = Math.round((i * 1000) / fps);
        if (want > clock) { await page.clock.runFor(want - clock); clock = want; }
        const f = await page.evaluate(([n, t, cam]) => window.__mmlDataset.frame(n, t, cam), [i, i / fps, cameras[i] as ClipCamera] as const);
        if (failure) throw failure;
        onFrame(i, f);
      }
      return info;
    } finally {
      await page.close();
    }
  };
  return { clip, version: browser.version(), close: () => browser.close() };
}
