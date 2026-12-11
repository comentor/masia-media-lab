#!/usr/bin/env node
// Thin launcher: the CLI is TypeScript that uses only erasable syntax, so node strips the types itself (node >= 22.18).
// On an older node: `pnpm --filter @masia-media-lab/gates gates check <video>` runs it through tsx.
try {
  await import('../src/main.ts');
} catch (error) {
  if (error && error.code === 'ERR_UNKNOWN_FILE_EXTENSION') {
    console.error('This node cannot run TypeScript directly (needs >= 22.18). Use: pnpm --filter @masia-media-lab/gates gates check <video>');
    process.exit(2);
  }
  throw error;
}
