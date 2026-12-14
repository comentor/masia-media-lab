/** Docker for the Blender container: is it there, which image, and the exact `docker run` of a render. */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_DIR } from './assets.ts';

export const BLENDER_VERSION = '5.2.3';
export const DOCKERFILE = join(PACKAGE_DIR, 'Dockerfile');
export const SCENE_DIR = join(PACKAGE_DIR, 'scene');

export type DockerStatus = { ok: true; os: string } | { ok: false; reason: string };

/** Docker with a running daemon that runs Linux containers, or what is missing, in words a person can act on. */
export function dockerStatus(): DockerStatus {
  const r = spawnSync('docker', ['version', '--format', '{{.Server.Os}}'], { encoding: 'utf8', timeout: 30_000 });
  if (r.error && (r.error as NodeJS.ErrnoException).code === 'ENOENT') {
    return { ok: false, reason: 'Docker is not installed: there is no `docker` command on PATH. Install Docker (Docker Desktop on Windows or macOS, Docker Engine on Linux) and run this again.' };
  }
  if (r.error) return { ok: false, reason: `docker did not answer: ${r.error.message}` };
  if (r.status !== 0) {
    const why = (r.stderr || r.stdout || '').trim().split('\n').slice(-2).join(' ');
    return { ok: false, reason: `the Docker daemon is not reachable (is Docker running?): ${why}` };
  }
  const os = r.stdout.trim();
  if (os !== 'linux') return { ok: false, reason: `Docker runs ${os || 'unknown'} containers; the Blender image is a Linux image. Switch Docker to Linux containers.` };
  return { ok: true, os };
}

/** The image tag: Blender's version and the first 12 hex of the Dockerfile's sha256, so a changed Dockerfile is a new image. */
export function imageTag(dockerfile = DOCKERFILE): string {
  const h = createHash('sha256').update(readFileSync(dockerfile)).digest('hex').slice(0, 12);
  return `masia-media-lab-blender:${BLENDER_VERSION}-${h}`;
}

export function imageId(tag: string): string | null {
  const r = spawnSync('docker', ['image', 'inspect', '--format', '{{.Id}}', tag], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Build the image when it is not there yet (the first build downloads Blender, ~385 MB). */
export async function ensureImage(tag: string, log: (l: string) => void = console.log): Promise<string> {
  const have = imageId(tag);
  if (have) return have;
  log(`building ${tag} (first time: downloads Blender ${BLENDER_VERSION})`);
  await run('docker', ['build', '-t', tag, '-f', DOCKERFILE, PACKAGE_DIR]);
  const id = imageId(tag);
  if (!id) throw new Error(`docker build finished but ${tag} is not there`);
  return id;
}

export interface Mount {
  src: string;
  dst: string;
  readonly?: boolean;
}

export interface RunSpec {
  image: string;
  mounts: Mount[];
  cpus?: number;
  memory?: string;
  gpu?: boolean;
  /** Run as this uid:gid so files written to a bind mount belong to the caller (Linux hosts). */
  user?: string;
  entrypoint?: string;
  args: string[];
}

/** The argv of `docker run` (pure: tested without Docker). */
export function dockerRunArgs(s: RunSpec): string[] {
  const a = ['run', '--rm'];
  if (s.cpus) a.push('--cpus', String(s.cpus));
  if (s.memory) a.push('--memory', s.memory);
  if (s.gpu) a.push('--gpus', 'all');
  if (s.user) a.push('--user', s.user);
  for (const m of s.mounts) a.push('--mount', `type=bind,src=${m.src},dst=${m.dst}${m.readonly ? ',readonly' : ''}`);
  if (s.entrypoint) a.push('--entrypoint', s.entrypoint);
  a.push(s.image, ...s.args);
  return a;
}

export function hostUser(): string | undefined {
  return typeof process.getuid === 'function' && typeof process.getgid === 'function' ? `${process.getuid()}:${process.getgid()}` : undefined;
}

/** Run a command, streaming its output line by line to `onLine` (default: through); rejects on a non-zero exit, with the last lines of
 * the output in the error when they went to `onLine`. */
export function run(cmd: string, args: string[], onLine?: (line: string) => void): Promise<void> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ['ignore', onLine ? 'pipe' : 'inherit', onLine ? 'pipe' : 'inherit'] });
    const tail: string[] = [];
    const line = (l: string): void => {
      tail.push(l);
      if (tail.length > 25) tail.shift();
      onLine!(l);
    };
    if (onLine) {
      for (const s of [p.stdout!, p.stderr!]) {
        let buf = '';
        s.setEncoding('utf8');
        s.on('data', (d: string) => {
          buf += d;
          let i: number;
          while ((i = buf.indexOf('\n')) >= 0) {
            line(buf.slice(0, i).replace(/\r$/, ''));
            buf = buf.slice(i + 1);
          }
        });
        s.on('end', () => buf && line(buf));
      }
    }
    p.on('error', fail);
    p.on('close', (code) => {
      if (code === 0) return ok();
      const last = tail.filter((l) => l.trim() !== '').slice(-15);
      fail(new Error(`${cmd} ${args[0]} exited with ${code}${last.length ? `; its last lines:\n  ${last.join('\n  ')}` : ''}`));
    });
  });
}
