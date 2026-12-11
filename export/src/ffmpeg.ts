import { spawn, type ChildProcess } from 'node:child_process';
import type { Writable } from 'node:stream';

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run a program to the end and collect its output. Never throws on a non-zero exit; the caller decides. */
export function run(cmd: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.on('error', (e) => reject(new Error(`cannot start ${cmd}: ${e.message}`)));
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

export async function runOrThrow(cmd: string, args: string[]): Promise<string> {
  const r = await run(cmd, args);
  if (r.code !== 0) throw new Error(`${cmd} exited ${r.code}: ${r.stderr.trim().split(String.fromCharCode(10)).slice(-6).join(' | ')}`);
  return r.stdout;
}

/** True when `ffmpeg` and `ffprobe` can be started (a test skips itself when they are not installed). */
export async function ffmpegAvailable(): Promise<boolean> {
  try {
    const a = await run('ffmpeg', ['-hide_banner', '-version']);
    const b = await run('ffprobe', ['-hide_banner', '-version']);
    return a.code === 0 && b.code === 0;
  } catch {
    return false;
  }
}

/** A running ffmpeg that takes frames on stdin. `write` waits for the pipe to drain, so memory stays bounded. */
export interface FrameSink {
  write(frame: Buffer): Promise<void>;
  /** Close stdin and wait for the encoder to finish; rejects with ffmpeg's last lines if it failed. */
  end(): Promise<void>;
  kill(): void;
}

export function startFrameSink(args: string[]): FrameSink {
  const child: ChildProcess = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  const stdin = child.stdin as Writable;
  let stderr = '';
  let failed: Error | null = null;
  child.stderr!.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
  stdin.on('error', (e) => {
    failed = failed ?? e;
  });
  const exited = new Promise<number>((resolve, reject) => {
    child.on('error', (e) => reject(new Error(`cannot start ffmpeg: ${e.message}`)));
    child.on('close', (code) => resolve(code ?? -1));
  });
  const tail = (): string => stderr.trim().split(String.fromCharCode(10)).slice(-6).join(' | ');
  return {
    async write(frame) {
      if (failed) throw new Error(`ffmpeg stopped taking frames: ${failed.message}; ${tail()}`);
      if (!stdin.write(frame)) await new Promise<void>((res) => stdin.once('drain', () => res()));
    },
    async end() {
      stdin.end();
      const code = await exited;
      if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${tail()}`);
    },
    kill() {
      child.kill();
    },
  };
}
