/** Open the page in the person's browser when they start the editor by hand; never in CI, in a pipe, or when asked not to. */
import { spawn } from 'node:child_process';

export interface OpenEnv {
  CI?: string | undefined;
  MML_NO_OPEN?: string | undefined;
}

export function shouldOpen(env: OpenEnv, isTty: boolean): boolean {
  if (!isTty) return false;
  if (env.MML_NO_OPEN !== undefined && env.MML_NO_OPEN !== '' && env.MML_NO_OPEN !== '0') return false;
  return env.CI === undefined || env.CI === '' || env.CI === '0' || env.CI === 'false';
}

/** The command that opens a URL on this platform. */
export function openCommand(url: string, platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '""', url] };
  if (platform === 'darwin') return { command: 'open', args: [url] };
  return { command: 'xdg-open', args: [url] };
}

/** Fire and forget: a missing opener is not an error, the URL is printed anyway. */
export function openBrowser(url: string): void {
  const { command, args } = openCommand(url);
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // no opener on this machine
  }
}
