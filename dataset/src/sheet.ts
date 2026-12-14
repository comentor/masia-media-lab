/**
 * A contact sheet of a dataset folder: one row per clip, and the frame, its depth, its normals and its mask side by side.
 *
 *   pnpm --filter @masia-media-lab/dataset sheet -- <dir> --out <file.jpg> [--frame 8] [--clips city-0000,island-0001]
 *
 * Depth is shown as grey, near bright and far dark, stretched between the 1st and 99th percentile of that frame's codes
 * (the code is already log depth); the sky is black. Normals are shown as their 8-bit codes, the masks in the legend's
 * colours. The sheet is laid out by the browser the generator already depends on and saved as JPEG, at the highest
 * quality that stays under `--max-kb` (300 by default).
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { decodePng, encodeRgb8 } from '@masia-media-lab/city/png';
import { frameFile } from './format.ts';
import { readManifest } from './seal.ts';

/** The depth codes of a frame as an 8-bit grey picture, near bright; returns RGB bytes. */
export function depthPicture(codes: Uint16Array): Uint8Array {
  const covered = Uint16Array.from(codes.filter((c) => c !== 0)).sort();
  const lo = covered[Math.floor(0.01 * (covered.length - 1))] ?? 0;
  const hi = covered[Math.floor(0.99 * (covered.length - 1))] ?? 1;
  const rgb = new Uint8Array(codes.length * 3);
  codes.forEach((c, p) => {
    const v = c === 0 ? 0 : Math.round(255 - 215 * Math.min(1, Math.max(0, (c - lo) / Math.max(1, hi - lo))));
    rgb.fill(v, p * 3, p * 3 + 3);
  });
  return rgb;
}

const dataUrl = (png: Uint8Array): string => `data:image/png;base64,${Buffer.from(png).toString('base64')}`;

export async function writeSheet(root: string, out: string, opts: { readonly frame?: number; readonly clips?: readonly string[]; readonly maxKb?: number } = {}): Promise<{ bytes: number; quality: number }> {
  const lines = readManifest(root).filter((l) => !opts.clips || opts.clips.includes(l.clip));
  if (lines.length === 0) throw new Error('sheet: no clips');
  const rows = lines.map((l) => {
    const i = Math.min(opts.frame ?? Math.floor(l.frames / 2), l.frames - 1);
    const file = (s: string): Uint8Array => new Uint8Array(readFileSync(join(root, l.clip, s, frameFile(i))));
    const depth = decodePng(file('depth'));
    return {
      label: `${l.clip} · ${l.shot} · ${l.subject} · frame ${i}`,
      tiles: [dataUrl(file('frames')), dataUrl(encodeRgb8(l.width, l.height, depthPicture(depth.samples))), dataUrl(file('normals')), dataUrl(file('masks'))],
      width: l.width,
      height: l.height,
    };
  });
  const w = rows[0]?.width ?? 256;
  const heads = ['frame', 'depth (near bright)', 'normals (view space)', 'mask (object ids)'];
  const html = `<!doctype html><html><body style="margin:0;background:#111;color:#ddd;font:12px/1.2 system-ui,sans-serif">
<div id="s" style="display:inline-grid;grid-template-columns:repeat(4,${w}px);gap:4px;padding:6px">
${heads.map((h) => `<div style="padding:2px 0 3px">${h}</div>`).join('')}
${rows.map((r) => `<div style="grid-column:1/-1;padding:5px 0 1px;color:#9ab">${r.label}</div>${r.tiles.map((t) => `<img src="${t}" width="${r.width}" height="${r.height}" style="display:block;image-rendering:pixelated">`).join('')}`).join('\n')}
</div></body></html>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 4 * w + 40, height: 400 } });
    await page.setContent(html);
    const sheet = page.locator('#s');
    const maxBytes = (opts.maxKb ?? 300) * 1024;
    for (let quality = 90; quality >= 40; quality -= 5) {
      const jpg = await sheet.screenshot({ type: 'jpeg', quality });
      if (jpg.length <= maxBytes || quality === 40) {
        writeFileSync(out, jpg);
        return { bytes: statSync(out).size, quality };
      }
    }
    throw new Error('unreachable');
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const opt = (name: string): string | undefined => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const values = new Set(['--out', '--frame', '--clips', '--max-kb'].flatMap((n) => [n, opt(n.slice(2))]));
  const dir = args.find((a) => !a.startsWith('--') && !values.has(a));
  const out = opt('out');
  if (!dir || !out) {
    console.error('usage: sheet <dir> --out <file.jpg> [--frame N] [--clips a,b] [--max-kb 300]');
    process.exit(2);
  }
  const base = process.env.INIT_CWD ?? process.cwd();
  writeSheet(resolve(base, dir), resolve(base, out), {
    frame: opt('frame') === undefined ? undefined : Number(opt('frame')),
    clips: opt('clips')?.split(','),
    maxKb: opt('max-kb') === undefined ? undefined : Number(opt('max-kb')),
  }).then((r) => console.log(`${out}: ${(r.bytes / 1024).toFixed(0)} KiB, JPEG quality ${r.quality}`)).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
