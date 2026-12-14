import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { staticHandler } from './src/node/static.ts';

const here = import.meta.dirname;
const repoRoot = resolve(here, '..');

/** Serve the monorepo read-only under /repo/, so the dev page can load ../spec/examples and the media beside it. */
const repoFiles = (): Plugin => ({
  name: 'mml-repo-files',
  configureServer(server) {
    server.middlewares.use(staticHandler(repoRoot, '/repo/'));
  },
});

export default defineConfig({
  root: here,
  plugins: [repoFiles()],
  // the island engine's code imports node:crypto for a hash no page computes; a page gets the module that says so if it is called
  resolve: { alias: { 'node:crypto': createRequire(import.meta.url).resolve('@masia-media-lab/island/crypto-browser') } },
  server: { host: '127.0.0.1', fs: { allow: [repoRoot] } },
  build: {
    target: 'es2022',
    rollupOptions: { input: { index: resolve(here, 'index.html'), capture: resolve(here, 'capture.html') } },
  },
});
