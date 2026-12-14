/**
 * The page as `pnpm dev` serves it: Vite in middleware mode behind the editor's own HTTP server.
 *
 * The server is made first (it finds a free port) and the page's middleware is handed in once Vite is up, so that Vite can be
 * given that server.
 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { PACKAGE_DIR } from './config';

export type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

export interface DevPage {
  /** What the editor server hands every request it does not answer itself. */
  middlewares: Middleware;
  /** The token a hot-reload socket has to bring (Vite refuses a socket without it). */
  token: string;
  close(): Promise<void>;
}

/** Vite for the page of an editor server that is already listening. */
export async function attachDevPage(server: Server, opts: { logLevel?: 'error' | 'silent' } = {}): Promise<DevPage> {
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: join(PACKAGE_DIR, 'app'),
    configFile: join(PACKAGE_DIR, 'vite.config.ts'),
    // the hot-reload socket rides on the editor's own server: its port is the page's port, whichever one was free. Vite's own
    // socket server would listen on a fixed port (24678), which only the first editor on the machine gets.
    server: { middlewareMode: true, hmr: { server } },
    appType: 'spa',
    ...(opts.logLevel ? { logLevel: opts.logLevel } : {}),
  });
  return { middlewares: vite.middlewares, token: vite.config.webSocketToken, close: () => vite.close() };
}

/**
 * A middleware that is there before the one it stands for: until `set` is called it answers 503, then it passes every request on.
 * The editor server takes it at creation; the dev page is set once it is up.
 */
export function lateMiddleware(): { handle: Middleware; set(mw: Middleware): void } {
  let target: Middleware | null = null;
  return {
    handle: (req, res, next) => {
      if (target) target(req, res, next);
      else res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '1' }).end('The page is still starting. Reload in a second.');
    },
    set: (mw) => {
      target = mw;
    },
  };
}
