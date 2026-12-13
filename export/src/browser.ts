import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { CaptureApi } from '@masia-media-lab/player/capture';
import type { FrameFormat } from './encode.ts';
import { ensurePlayerBuild } from './build.ts';
import { serveRootFor } from './paths.ts';
import { startServer, type CaptureServer } from './server.ts';

/**
 * Chromium flags that keep the raster the same from run to run: sRGB output (no display profile), no font hinting or
 * LCD smoothing (those depend on the machine's settings), no GPU (the canvas is a software canvas anyway).
 */
export const CHROMIUM_ARGS = [
  '--force-color-profile=srgb',
  '--font-render-hinting=none',
  '--disable-lcd-text',
  '--disable-gpu',
  '--hide-scrollbars',
  '--mute-audio',
];

export type LoadInfo = Awaited<ReturnType<CaptureApi['load']>>;

export interface CaptureOptions {
  specFile: string;
  /** Folder served read-only under /repo/ (default: the nearest workspace or git root above the spec). */
  root?: string;
  /** Pixels per design pixel: 1 renders at the spec's size, 1.5 turns 1280x720 into 1920x1080. */
  scale?: number;
  lang?: string;
  captions?: 'off' | 'sentence' | 'karaoke';
  masia?: boolean;
  /** A system browser channel ("chrome") instead of the bundled Chromium, for H.264 decode of source clips. */
  channel?: string;
  /**
   * More Chromium flags, after `CHROMIUM_ARGS`. For a test of what the export does when the browser lacks something (WebGL, say);
   * a render made with them is not the export's render.
   */
  args?: readonly string[];
}

export interface CaptureSession {
  info: LoadInfo;
  /** The encoded pixels of the frame at `tMs`: raw RGBA or a PNG. Throws if the render read a wall clock. */
  frame(tMs: number, format: FrameFormat): Promise<Buffer>;
  /** SHA-256 of the pixels at `tMs`. */
  hash(tMs: number): Promise<string>;
  close(): Promise<void>;
}

/** Open the capture page on a spec: build the player if needed, serve it, start a browser, load the film. */
export async function openCapture(opts: CaptureOptions): Promise<CaptureSession> {
  const { distDir } = await ensurePlayerBuild();
  const root = serveRootFor(opts.specFile, opts.root);
  let server: CaptureServer | null = null;
  let browser: Browser | null = null;
  const closeAll = async (): Promise<void> => {
    await browser?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
  };
  try {
    server = await startServer({ distDir, root });
    browser = await chromium.launch({ headless: true, args: [...CHROMIUM_ARGS, ...(opts.args ?? [])], ...(opts.channel ? { channel: opts.channel } : {}) });
    const context: BrowserContext = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
    const page: Page = await context.newPage();
    page.setDefaultTimeout(120_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    page.on('console', (m) => {
      // A file that fails to load is not a render error: the player reports it through info.missing and draws a
      // placeholder, so the browser's own "Failed to load resource" line is left out here.
      if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) problems.push(`console: ${m.text()}`);
    });
    // Files the page asked for and did not get. Only named when the page never becomes ready: a missing film file is
    // the player's business (above), a missing script of the page itself is why it has no API.
    const notLoaded: string[] = [];
    page.on('response', (r) => {
      if (r.status() >= 400) notLoaded.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    await page.goto(`${server.origin}/capture.html`, { waitUntil: 'load' });
    // The page is ready when it has defined its API, so that is what is waited for rather than the load event; a page
    // that never defines it fails with what it said and what it could not load, not with a TypeError.
    await page.waitForFunction(() => '__MML__' in window, undefined, { timeout: 30_000 }).catch((e: unknown) => {
      const said = [...problems, ...notLoaded.map((f) => `not loaded: ${f}`)];
      throw new Error(`the capture page did not define its API: ${said.join(' | ') || (e instanceof Error ? e.message : String(e))}`);
    });
    const info = await page.evaluate(
      (a) => (window as unknown as { __MML__: CaptureApi }).__MML__.load(a),
      { specUrl: server.urlOf(opts.specFile), scale: opts.scale, lang: opts.lang, captions: opts.captions ?? 'off', masia: opts.masia },
    );
    const check = (): void => {
      if (problems.length) throw new Error(problems.splice(0).join(' | '));
    };
    return {
      info,
      async frame(tMs, format) {
        const r = await page.evaluate(([t, f]) => (window as unknown as { __MML__: CaptureApi }).__MML__.frame(t as number, f as FrameFormat), [tMs, format] as const);
        check();
        if (r.wallReads !== 0) throw new Error(`frame at ${tMs} ms read a wall clock or Math.random ${r.wallReads} time(s)`);
        return Buffer.from(r.data, 'base64');
      },
      async hash(tMs) {
        const r = await page.evaluate((t) => (window as unknown as { __MML__: CaptureApi }).__MML__.hash(t), tMs);
        check();
        if (r.wallReads !== 0) throw new Error(`frame at ${tMs} ms read a wall clock or Math.random ${r.wallReads} time(s)`);
        return r.hash;
      },
      close: closeAll,
    };
  } catch (e) {
    await closeAll();
    throw e;
  }
}
