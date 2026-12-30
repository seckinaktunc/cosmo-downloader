import { createWriteStream, statSync } from 'fs';
import { resolve } from 'path';
import type { DownloadLogAppend } from '../../shared/types';

// File writes can reach disk before the corresponding appends reach the renderer.
// Page reads and appends must agree on the last complete row.
const committedSizes = new Map<string, number>();

export function getCommittedLogSize(logPath: string): number | undefined {
  return committedSizes.get(logPath);
}

export function createLogWriter(
  logPath: string,
  notify: (append: DownloadLogAppend) => void
): { append: (chunk: string) => void; close: () => Promise<void> } {
  const path = resolve(logPath);
  let size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  committedSizes.set(path, size);
  const stream = createWriteStream(path, { flags: 'a' });
  let pending = '';
  let pendingCR = false;

  function emit(lines: string[]): void {
    if (!lines.length) return;
    const endOffset = size - Buffer.byteLength(pending) - (pendingCR ? 1 : 0);
    committedSizes.set(path, endOffset);
    notify({ logPath, lines, timestamp: new Date().toISOString(), endOffset });
  }

  return {
    append(chunk) {
      stream.write(chunk, (error) => {
        if (error) return;
        size += Buffer.byteLength(chunk);
        // Scan only new bytes, even when one metadata row spans many writes.
        // A trailing CR may be the first half of a split CRLF pair.
        const text = pendingCR ? '\r' + chunk : chunk;
        pendingCR = text.endsWith('\r');
        const lines = (pendingCR ? text.slice(0, -1) : text).split(/\r\n?|\n/);
        lines[0] = pending + lines[0];
        pending = lines.pop() ?? '';
        emit(lines);
      });
    },
    close() {
      return new Promise<void>((done) => {
        stream.end(() => {
          if (pending || pendingCR) {
            const line = pending;
            pending = '';
            pendingCR = false;
            emit([line]);
          }
          committedSizes.delete(path);
          done();
        });
      });
    }
  };
}
