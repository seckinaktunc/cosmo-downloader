import { readdir, lstat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { getCommittedLogSize } from './logWriter';

export async function expireLogs(directory: string, days: number, now = Date.now()): Promise<void> {
  const root = resolve(directory);
  if (!Number.isFinite(days) || days <= 0 || !(await lstat(root).catch(() => null))?.isDirectory())
    return;
  const cutoff = now - days * 86400000;
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.log')) continue;
    const path = join(root, entry.name);
    try {
      const info = await lstat(path);
      if (info.isFile() && info.mtimeMs < cutoff && getCommittedLogSize(path) === undefined)
        await unlink(path);
    } catch {
      // A log can move or be in use during cleanup. Retry at the next pass.
    }
  }
}
