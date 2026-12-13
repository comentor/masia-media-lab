/**
 * A service that answers from a recording, for the tests of the models plugged in as one file (test/fixtures/adapters/): each request gets
 * the next answer recorded for it (the last one again when they run out), and every request is kept with the key it carried.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedAnswer {
  readonly status: number;
  readonly json?: unknown;
  readonly body?: Uint8Array;
  /** The content type of `body` (default video/mp4). */
  readonly type?: string;
}

export async function recorded(answers: Record<string, ReadonlyArray<RecordedAnswer>>) {
  const asked: Array<{ readonly what: string; readonly auth: string | undefined }> = [];
  const served = new Map<string, number>();
  const server = createServer((req, res) => {
    const what = `${req.method} ${req.url}`;
    asked.push({ what, auth: req.headers.authorization });
    req.resume();
    req.on('end', () => {
      const list = answers[what];
      if (!list) return void res.writeHead(404).end();
      const k = served.get(what) ?? 0;
      served.set(what, k + 1);
      const a = list[Math.min(k, list.length - 1)]!;
      if (a.body) return void res.writeHead(a.status, { 'content-type': a.type ?? 'video/mp4' }).end(a.body);
      res.writeHead(a.status, { 'content-type': 'application/json' }).end(JSON.stringify(a.json));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  return { url, asked, close: () => new Promise<void>((done) => server.close(() => done())) };
}
