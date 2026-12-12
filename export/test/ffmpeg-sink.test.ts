import { afterEach, describe, expect, it } from 'vitest';
import { startFrameSink, type FrameSink } from '../src/ffmpeg.ts';

// The sink is driven with node itself standing in for ffmpeg: a real child process with real pipes, and no ffmpeg needed.
const node = process.execPath;
const sinks: FrameSink[] = [];
const open = (script: string): FrameSink => {
  const sink = startFrameSink(['-e', script], node);
  sinks.push(sink);
  return sink;
};

afterEach(() => {
  while (sinks.length) sinks.pop()?.kill();
});

const HUNG = Symbol('hung');
/** The outcome of a promise, or HUNG when it has not settled within `ms`. */
const settle = <T>(p: Promise<T>, ms = 8000): Promise<{ ok: T } | { err: Error } | typeof HUNG> =>
  Promise.race([
    p.then(
      (ok) => ({ ok }),
      (err: Error) => ({ err }),
    ),
    new Promise<typeof HUNG>((resolve) => setTimeout(() => resolve(HUNG), ms)),
  ]);

describe('frame sink: the encoder dies', () => {
  it('rejects a write that is waiting for the pipe to drain instead of waiting forever', async () => {
    // never reads its input, then exits with 3: the 8 MB frame cannot drain and the writer has to be told why
    const sink = open('setTimeout(() => process.exit(3), 300)');
    const outcome = await settle(sink.write(Buffer.alloc(8 * 1024 * 1024)));
    expect(outcome).not.toBe(HUNG);
    expect(outcome).toMatchObject({ err: expect.objectContaining({ message: expect.stringMatching(/ffmpeg/) }) });
  }, 20_000);

  it('rejects the next write once the encoder has gone', async () => {
    const sink = open('process.exit(4)');
    await new Promise((resolve) => setTimeout(resolve, 500));
    const outcome = await settle(sink.write(Buffer.alloc(1024)));
    expect(outcome).not.toBe(HUNG);
    expect(outcome).toHaveProperty('err');
  }, 20_000);
});

describe('frame sink: the encoder cannot be started', () => {
  it('says so from write() and end(), and leaves no unhandled rejection behind', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const sink = startFrameSink([], 'mml-no-such-encoder-binary');
      sinks.push(sink);
      // long enough for the spawn error to arrive before anything listens for the exit
      await new Promise((resolve) => setTimeout(resolve, 300));
      const written = await settle(sink.write(Buffer.alloc(1024)));
      expect(written).not.toBe(HUNG);
      expect(written).toMatchObject({ err: expect.objectContaining({ message: expect.stringMatching(/cannot start ffmpeg/) }) });
      const ended = await settle(sink.end());
      expect(ended).toMatchObject({ err: expect.objectContaining({ message: expect.stringMatching(/cannot start ffmpeg/) }) });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  }, 20_000);
});

describe('frame sink: a healthy encoder', () => {
  it('takes frames, then ends cleanly when the child exits 0', async () => {
    const sink = open("process.stdin.on('data', () => {}); process.stdin.on('end', () => process.exit(0))");
    for (let i = 0; i < 4; i += 1) await sink.write(Buffer.alloc(2 * 1024 * 1024));
    await expect(sink.end()).resolves.toBeUndefined();
  }, 20_000);

  it('rejects end() with the exit code and the last stderr lines when the child fails', async () => {
    const sink = open("process.stdin.resume(); process.stderr.write('boom: bad input\\n'); process.stdin.on('end', () => process.exit(5))");
    await sink.write(Buffer.alloc(1024));
    await expect(sink.end()).rejects.toThrow(/exited 5.*boom: bad input/);
  }, 20_000);
});
