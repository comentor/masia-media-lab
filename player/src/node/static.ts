import { createReadStream, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';

const MIME: Record<string, string> = {
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
};

/**
 * A `Host` header that names this machine. A server bound to 127.0.0.1 still answers a page on another name that resolves
 * here (DNS rebinding), so every local server here refuses any other host.
 */
export function isLocalHost(header: string | undefined): boolean {
  if (!header) return false;
  const host = header.startsWith('[') ? header.slice(0, header.indexOf(']') + 1) : header.split(':')[0];
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/**
 * Never served by any server here, wherever it sits under the served folder: the git history and env files (the editor
 * keeps its API key in `.env`). `rel` is a path relative to that folder. Names are compared in lower case: on a
 * case-insensitive file system (Windows, macOS) `.GIT` and `.ENV` are the same files.
 */
export function isPrivatePath(rel: string): boolean {
  return rel.split(sep).some((segment) => {
    const name = segment.toLowerCase();
    return name === '.git' || name.startsWith('.env');
  });
}

/**
 * Streams a file (or the bytes `start` to `end` of it) into a response whose headers are already written. A client that
 * goes away closes the file; a read that fails ends the response. Nothing is left open and nothing is thrown.
 */
export function pipeFile(file: string, res: ServerResponse, range?: { start: number; end: number }): void {
  if (range && range.end < range.start) {
    res.end(); // an empty file has no byte range to read
    return;
  }
  pipeline(createReadStream(file, range), res, () => undefined);
}

/**
 * A read-only static file handler for a directory, with Range support (a video decoder reads byte ranges). Serves
 * `prefix + relative path` out of `root` to this machine only; refuses anything that resolves outside it, the git
 * history and env files. Connect-style: `(req, res, next)`; used by the Vite dev server and by the export's capture
 * server, so both resolve a spec's relative `src` the same way.
 */
export function staticHandler(root: string, prefix = '/repo/') {
  const base = resolve(root);
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith(prefix) || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
    if (!isLocalHost(req.headers.host)) {
      res.statusCode = 403;
      res.end('this server answers only this machine');
      return;
    }
    let file: string;
    try {
      file = resolve(base, decodeURIComponent(url.pathname.slice(prefix.length)));
    } catch {
      res.statusCode = 400;
      res.end();
      return;
    }
    if (file !== base && !file.startsWith(base + sep)) {
      res.statusCode = 403;
      res.end('outside the served root');
      return;
    }
    if (isPrivatePath(relative(base, file))) {
      res.statusCode = 403;
      res.end('not served');
      return;
    }
    let size: number;
    try {
      const st = statSync(file);
      if (!st.isFile()) throw new Error('not a file');
      size = st.size;
    } catch {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    const headers: Record<string, string | number> = {
      'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    };
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    let start = 0;
    let end = size - 1;
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), size - 1);
      } else {
        start = Math.max(0, size - Number(range[2]));
      }
      if (start > end || start >= size) {
        res.writeHead(416, { 'content-range': `bytes */${size}` });
        res.end();
        return;
      }
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    } else {
      res.writeHead(200, { ...headers, 'content-length': size });
    }
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    pipeFile(file, res, { start, end });
  };
}
