#!/usr/bin/env node
// Starts Claude Code and copies everything it prints to a log file as well, so the eval can read the token counts of its
// final `result` event (the editor's session class keeps only the cost). Usage, as the eval calls it:
//   node tee-claude.mjs <log file> '<JSON [command, ...args] that starts claude>' <claude arguments...>
// stdin goes through, stderr is inherited, the exit code is Claude Code's. The child's pid is written to <log>.pid, so the
// eval can stop a Claude Code left behind when this wrapper itself was killed.
import { spawn } from 'node:child_process';
import { createWriteStream, writeFileSync } from 'node:fs';

const [log, launchJson, ...rest] = process.argv.slice(2);
if (!log || !launchJson) {
  console.error('usage: tee-claude.mjs <log> <launch json> [claude args...]');
  process.exit(2);
}
const [command, ...launchArgs] = JSON.parse(launchJson);
const out = createWriteStream(log);
const child = spawn(command, [...launchArgs, ...rest], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
writeFileSync(`${log}.pid`, String(child.pid ?? ''));

process.stdin.pipe(child.stdin);
child.stdin.on('error', () => undefined);
child.stdout.on('data', (chunk) => {
  out.write(chunk);
  process.stdout.write(chunk);
});
child.on('error', (err) => {
  console.error(`Could not start Claude Code: ${err.message}`);
  out.end(() => process.exit(1));
});
child.on('exit', (code) => {
  out.end(() => process.exit(code ?? 1));
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill());
