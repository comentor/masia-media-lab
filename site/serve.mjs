// A static server for site/dist that answers the way GitHub Pages does for a project site: everything lives under one
// prefix (/masia-media-lab/), a folder is served by its index.html, a folder asked for without its slash is redirected to
// it, and anything else is a 404. Used by `preview`, by the screenshot script and by the browser test, which reads the log.
//
//   node serve.mjs                 serves site/dist on http://127.0.0.1:5190/masia-media-lab/
//   node serve.mjs --port 5191 --dir <folder>
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The path GitHub Pages serves this repository's site under: https://comentor.github.io/masia-media-lab/. */
export const BASE = '/masia-media-lab/';
export const SITE_DIST = resolve(fileURLToPath(import.meta.url), '../dist');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

async function isFile(path) {
  try { return (await stat(path)).isFile(); } catch { return false; }
}
async function isDir(path) {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

/**
 * Serve `dir` under `base` on 127.0.0.1 (`port` 0 picks a free one). Every request is appended to `log` as
 * { path, status }, so a test can see what the pages asked for, including what a web worker asked for.
 */
export async function serveSite({ dir = SITE_DIST, base = BASE, port = 0 } = {}) {
  const root = resolve(dir);
  const log = [];
  const server = createServer(async (req, res) => {
    const raw = new URL(req.url ?? '/', 'http://site').pathname;
    let path = raw;
    const answer = (status, headers = {}, body = '') => {
      log.push({ path, status });
      res.writeHead(status, headers).end(body);
    };
    try { path = decodeURIComponent(raw); } catch { return answer(400, { 'content-type': 'text/plain' }, 'bad path'); }
    if (req.method !== 'GET' && req.method !== 'HEAD') return answer(405, { allow: 'GET, HEAD' });
    if (!path.startsWith(base)) return answer(404, { 'content-type': 'text/plain' }, 'not found');
    const file = resolve(root, path.slice(base.length));
    if (file !== root && !file.startsWith(root + sep)) return answer(404, { 'content-type': 'text/plain' }, 'not found');
    if (!path.endsWith('/') && (await isDir(file))) return answer(301, { location: `${path}/` });
    const target = path.endsWith('/') ? join(file, 'index.html') : file;
    if (!(await isFile(target))) return answer(404, { 'content-type': 'text/plain' }, 'not found');
    const body = await readFile(target);
    answer(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream', 'cache-control': 'no-store' }, req.method === 'HEAD' ? '' : body);
  });
  await new Promise((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', done));
  const address = server.address();
  return {
    origin: `http://127.0.0.1:${address.port}`,
    url: `http://127.0.0.1:${address.port}${base}`,
    log,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback; };
  const dir = resolve(opt('dir', SITE_DIST));
  if (!(await isFile(join(dir, 'index.html')))) {
    console.error(`${dir} has no index.html: run \`pnpm site\` first.`);
    process.exit(1);
  }
  const site = await serveSite({ dir, port: Number(opt('port', '5190')) });
  console.log(`site: ${site.url}  (serves ${dir}; Ctrl+C stops)`);
}
