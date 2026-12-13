/**
 * A headless browser that draws the sphere: Playwright's Chromium on software GL (SwiftShader) by default, the page `page.ts`
 * bundled by esbuild, the page clock installed and frozen. The render CLI (`render.ts`) and the browser tests use it.
 *
 * A frame is asked for by layer second; the page poses the rig with `poseAt` and reads back a PNG. The page clock never moves, so
 * a frame that read the time would show it: none does. Math.random is counted on the page, and a frame reports its reads.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright';
import { GPU_GL, SOFTWARE_GL } from '@masia-media-lab/city/gl-flags';
import { skinFile } from './artifacts.mjs';
import type { SphereParamsInput } from './params';
import type { InitConfig, PageInfo, SheetCell } from './page';

const here = import.meta.dirname;

export const sha256 = (buf: Uint8Array): string => createHash('sha256').update(buf).digest('hex');

/** The page as one script. */
export async function bundlePage(): Promise<string> {
  const r = await build({
    entryPoints: [join(here, 'page.ts')], bundle: true, format: 'iife', target: 'chrome120', write: false, minify: false,
    logLevel: 'silent', legalComments: 'none',
  });
  return (r.outputFiles[0] as { text: string }).text;
}

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

/**
 * A skin as the page takes it: a data URL, or null for the bare colour. `skin` is an artifact id (`skin-film`), a short name
 * (`film` for `skin-film`), a path to an image, or `none`.
 */
export function skinDataUrl(skin: string, cwd = process.cwd()): string | null {
  if (skin === '' || skin === 'none') return null;
  const asPath = resolve(cwd, skin);
  const file = /[./\\]/.test(skin) && existsSync(asPath) ? asPath : skinFile(skin.startsWith('skin-') ? skin : `skin-${skin}`);
  const mime = MIME[extname(file).toLowerCase()];
  if (!mime) throw new Error(`sphere: a skin is a jpg, png or webp image, not ${file}`);
  return `data:${mime};base64,${readFileSync(file).toString('base64')}`;
}

export interface Frame {
  readonly png: Buffer;
  readonly sha: string;
  readonly t: number;
  readonly geometryHash: string;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly randomReads: number;
  readonly ms: number;
}

export interface SessionOptions {
  readonly width: number;
  readonly height: number;
  readonly params: SphereParamsInput;
  /** A data URL; when absent, the skin named by `params.skin`. */
  readonly skin?: string | null;
  readonly gpu?: boolean;
  /** The bundled page, when the caller already has it (`bundlePage`). */
  readonly code?: string;
}

export interface Session {
  readonly info: PageInfo;
  frame(t: number): Promise<Frame>;
  setSkin(dataUrl: string | null): Promise<void>;
  sheet(cells: readonly SheetCell[], cols: number, cellW: number, cellH: number, title: string): Promise<Buffer>;
  close(): Promise<void>;
}

const pngOf = (dataUrl: string): Buffer => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

type Win = { __sphere: { init(c: InitConfig): Promise<PageInfo>; frame(t: number): unknown; setSkin(s: string | null): Promise<void>; sheet(...a: unknown[]): Promise<string> } };

export async function openSession(o: SessionOptions): Promise<Session> {
  const code = o.code ?? await bundlePage();
  const skin = o.skin !== undefined ? o.skin : skinDataUrl(o.params.skin ?? 'skin-film');
  const browser: Browser = await chromium.launch({ args: o.gpu ? GPU_GL : SOFTWARE_GL });
  try {
    const page: Page = await browser.newPage({ viewport: { width: o.width, height: o.height }, deviceScaleFactor: 1 });
    const errors: Error[] = [];
    page.on('pageerror', (e) => { errors.push(e); });
    // The page clock: installed and paused, never run. Date, performance.now, timers and rAF stand still for the whole session.
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(60_000);
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#000"><canvas id="c" width="${o.width}" height="${o.height}"></canvas></body></html>`);
    await page.addScriptTag({ content: code });
    const cfg: InitConfig = { width: o.width, height: o.height, params: o.params, skin };
    const info = await page.evaluate((c) => (window as unknown as Win).__sphere.init(c), cfg);
    const check = (): void => { if (errors.length) throw errors[0]; };
    return {
      info,
      async frame(t) {
        const t0 = Date.now();
        const f = await page.evaluate((s) => (window as unknown as Win).__sphere.frame(s), t) as Omit<Frame, 'png' | 'sha' | 'ms'> & { png: string };
        check();
        const png = pngOf(f.png);
        return { ...f, png, sha: sha256(png), ms: Date.now() - t0 };
      },
      async setSkin(dataUrl) {
        await page.evaluate((s) => (window as unknown as Win).__sphere.setSkin(s), dataUrl);
        check();
      },
      async sheet(cells, cols, cellW, cellH, title) {
        const url = await page.evaluate((a) => (window as unknown as Win).__sphere.sheet(...a), [cells, cols, cellW, cellH, title] as unknown[]);
        check();
        return pngOf(url);
      },
      close: () => browser.close(),
    };
  } catch (err) {
    await browser.close();
    throw err;
  }
}
