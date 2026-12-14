/**
 * The scene renderer the editor registers for `studio_scene_render` (`registerSceneRenderer`): the film export's own
 * `render --scene` in a child process, so the editor loads no browser.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { SceneRenderer } from '@masia-media-lab/studio-tools';
import { PACKAGE_DIR } from './config';

/** Where the film export's command line is. */
export const EXPORT_DIR = resolve(PACKAGE_DIR, '..', 'export');

export interface RenderProgress {
  readonly scene: string;
  readonly done: number;
  readonly total: number;
}

/**
 * The scene renderer the editor registers: `film render <copy of the draft> --scene <id> --from --to [--layers engine]
 * --scale --no-audio --out <file>`, run by the export package in a child process. The draft is written next to the film file
 * for the render (its relative `src` values resolve there) and removed after it. `onProgress` hears every frame count the
 * export prints.
 */
export function exportSceneRenderer(opts: { onProgress?: (p: RenderProgress) => void; exportDir?: string } = {}): SceneRenderer {
  const exportDir = opts.exportDir ?? EXPORT_DIR;
  return async (req) => {
    const started = performance.now();
    await mkdir(dirname(req.out), { recursive: true });
    const copy = join(req.mediaDir, `.studio-render-${randomBytes(4).toString('hex')}.json`);
    await writeFile(copy, JSON.stringify(req.spec));
    const args = [
      '--import', 'tsx', join(exportDir, 'src', 'cli.ts'), 'render', copy,
      '--scene', req.scene, '--from', String(req.fromS), '--to', String(req.toS),
      ...(req.layers === 'engine' ? ['--layers', 'engine'] : []),
      '--scale', String(req.scale), '--no-audio', '--out', req.out,
    ];
    try {
      const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>((done, fail) => {
        const child = spawn(process.execPath, args, { cwd: exportDir, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (b: Buffer) => (stdout += b.toString()));
        child.stderr.on('data', (b: Buffer) => {
          const text = b.toString();
          stderr += text;
          for (const m of text.matchAll(/(\d+)\/(\d+) frames/g)) opts.onProgress?.({ scene: req.scene, done: Number(m[1]), total: Number(m[2]) });
        });
        child.on('error', fail);
        child.on('close', (code) => (code === 0 ? done({ stdout, stderr }) : fail(new Error(lastLine(stderr) || `the export exited with ${code}`))));
      });
      const m = /: (\d+)x(\d+) [\d.]+ fps, (\d+) frames/.exec(stdout);
      if (!m) throw new Error(`the export did not say what it wrote: ${lastLine(stdout) || lastLine(stderr)}`);
      return { width: Number(m[1]), height: Number(m[2]), frames: Number(m[3]), seconds: (performance.now() - started) / 1000 };
    } finally {
      await rm(copy, { force: true });
    }
  };
}

const lastLine = (text: string): string => text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
