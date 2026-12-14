/**
 * The folder a test puts a keys file in: the temporary folder, except on Windows, where it is the user's own one under
 * %LOCALAPPDATA% (on the system drive, which is NTFS). TEMP can be moved to a drive that keeps no access rights (FAT, exFAT), and
 * a keys file there is refused. The editor, neural, gen and evals tests and their vitest configs use it too.
 */
import { mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export function keysTestRoot(): string {
  if (process.platform !== 'win32') return tmpdir();
  const root = join(process.env['LOCALAPPDATA']?.trim() || join(homedir(), 'AppData', 'Local'), 'Temp');
  mkdirSync(root, { recursive: true });
  return root;
}
