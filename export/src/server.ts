import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { staticHandler } from '@masia-media-lab/player/node';
import { servedPath } from './paths.ts';

export interface CaptureServer {
  origin: string;
  /** The URL a file under the served root is reachable at. */
  urlOf(file: string): string;
  close(): Promise<void>;
}

/**
 * The capture page's local server, loopback only, an ephemeral port: the built player at `/`, and the folder a spec
 * lives in (read-only, with Range support for video) at `/repo/`. No network beyond this machine is involved.
 */
export async function startServer(opts: { distDir: string; root: string }): Promise<CaptureServer> {
  const repo = staticHandler(opts.root, '/repo/');
  const dist = staticHandler(opts.distDir, '/');
  const server: Server = createServer((req, res) => {
    repo(req, res, () =>
      dist(req, res, () => {
        res.statusCode = 404;
        res.end('not found');
      }),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    urlOf: (file) => origin + servedPath(opts.root, file),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
