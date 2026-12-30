import {
  closeSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  renameSync,
  unlinkSync
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, dirname, join, resolve, toNamespacedPath } from 'node:path';

export const OUTPUT_PREFIX = 'cosmo-output|';

export function createStagingDirectory(destination: string): string {
  // OS temporary storage and the selected drive may be different filesystems.
  // Private per-job staging also isolates concurrent transfers of the same title.
  const parent = dirname(resolve(destination));
  mkdirSync(parent, { recursive: true });
  const prefix = join(parent, '.cosmo-');
  try {
    return mkdtempSync(prefix);
  } catch (error) {
    // Win32 may reject a long staging path even when mkdir accepted the parent.
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== 'win32' || (code !== 'ENAMETOOLONG' && code !== 'ENOENT')) throw error;
    return mkdtempSync(toNamespacedPath(prefix));
  }
}

export function finalizedSource(directory: string, reportedPath?: string): string {
  if (!reportedPath) throw new Error('yt-dlp did not report a finalized output.');
  const name: unknown = JSON.parse(reportedPath);
  if (typeof name !== 'string') throw new Error('Invalid yt-dlp output path.');
  const file = resolve(directory, name);
  if (dirname(file) !== resolve(directory) || !/^source\.[a-z0-9]+$/i.test(basename(file))) {
    throw new Error('Unexpected yt-dlp output path.');
  }
  const info = lstatSync(file);
  if (!info.isFile() || !info.size) throw new Error('yt-dlp produced no usable output.');
  return file;
}

export function publishOutput(output: string, destination: string): void {
  // Linking publishes a complete file atomically and never clobbers a file
  // that another process added after the duplicate-name check.
  try {
    linkSync(output, destination);
    return;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!code || !['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS', 'EINVAL', 'UNKNOWN'].includes(code))
      throw error;
  }
  // exFAT and some network volumes lack hard links. Reserve the name before
  // replacing our own empty placeholder with the staged file on the same drive.
  closeSync(openSync(destination, 'wx'));
  try {
    renameSync(output, destination);
  } catch (error) {
    try {
      unlinkSync(destination);
    } catch {
      /* The drive may have disconnected. */
    }
    throw error;
  }
}

export async function removeStagingDirectory(directory: string): Promise<void> {
  if (!directory) return;
  await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
