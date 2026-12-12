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

export function startFrameSink(args: string[], command = 'ffmpeg'): FrameSink {
  const child: ChildProcess = spawn(command, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  const stdin = child.stdin as Writable;
  let stderr = '';
  let failed: Error | null = null;
  let spawnError: Error | null = null;
  child.stderr!.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
  stdin.on('error', (e) => {
    failed = failed ?? e;
  });
  const exited = new Promise<number>((resolve, reject) => {
    child.on('error', (e) => {
      spawnError = new Error(`cannot start ffmpeg: ${e.message}`);
      reject(spawnError);
    });
    child.on('close', (code) => resolve(code ?? -1));
  });
  // `end()` is the one that reports it; until then a spawn error must not be an unhandled rejection
  exited.catch(() => undefined);
  const tail = (): string => stderr.trim().split(String.fromCharCode(10)).slice(-6).join(' | ');
  /** The encoder is gone or going: wait for its last words, then say why. */
  const stopped = async (): Promise<Error> => {
    if (spawnError) return spawnError;
    // its stderr is complete once it has closed; a child that closed its input and lingers is not waited for
    let timer: NodeJS.Timeout | undefined;
    const code = await Promise.race([exited.catch(() => null), new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), 2000)))]);
    clearTimeout(timer);
    if (spawnError) return spawnError;
    return new Error(`ffmpeg stopped taking frames${failed ? `: ${(failed as Error).message}` : code !== null ? ` (exited ${code})` : ''}; ${tail()}`);
  };
  return {
    async write(frame) {
      if (spawnError) throw spawnError;
      if (failed || stdin.destroyed) throw await stopped();
      if (!stdin.write(frame)) {
        if (stdin.destroyed) throw await stopped();
        // `drain` never comes when the encoder dies with the pipe full: its end, an error and a close all stop the wait
        await new Promise<void>((resolve) => {
          const done = (): void => {
            stdin.off('drain', done);
            stdin.off('error', done);
            stdin.off('close', done);
            resolve();
          };
          stdin.once('drain', done);
          stdin.once('error', done);
          stdin.once('close', done);
        });
        if (failed || stdin.destroyed) throw await stopped();
      }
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
