import { readFile, writeFile, stat } from 'fs/promises';
import { compactLogContent } from '../../shared/logCompaction';

export async function compactDownloadLogFile(logPath: string): Promise<boolean> {
  // Compaction is optional. Bound the synchronous parsing and retained copies.
  if ((await stat(logPath)).size > 1024 * 1024) return false;
  const content = await readFile(logPath, 'utf8');
  const compacted = compactLogContent(content);
  if (compacted !== content) {
    await writeFile(logPath, compacted, 'utf8');
    return true;
  }
  return false;
}
