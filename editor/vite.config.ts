import react from '@vitejs/plugin-react';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./app', import.meta.url)),
  plugins: [react()],
  // the island engine's code imports node:crypto for a hash no page computes; the page gets the module that says so if it is called
  resolve: { alias: { 'node:crypto': createRequire(import.meta.url).resolve('@masia-media-lab/island/crypto-browser') } },
  build: { outDir: fileURLToPath(new URL('./dist', import.meta.url)), emptyOutDir: true },
});
