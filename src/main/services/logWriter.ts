import { createWriteStream, statSync } from 'fs';
import { resolve } from 'path';
import type { DownloadLogAppend } from '../../shared/types';
import { MAX_LOG_ROW_BYTES, redactDiagnostic } from './diagnostics';

const committedSizes = new Map<string, number>();
export function getCommittedLogSize(logPath: string): number | undefined {
  return committedSizes.get(resolve(logPath));
}

export function createLogWriter(
  logPath: string,
  notify: (append: DownloadLogAppend) => void
): { append: (chunk: string) => void; close: () => Promise<void> } {
  const path = resolve(logPath);
  let size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  const stream = createWriteStream(path, { flags: 'a', mode: 0o600 });
  committedSizes.set(path, size);
  let failed = false;
  let ending = false;
  let pending = '';
  let pendingCR = false;
  let oversize = false;
  const closed = new Promise<void>((done) => {
    stream.on('error', () => {
      failed = true;
      console.warn('Diagnostic logging unavailable. Media processing will continue.');
    });
    stream.once('close', () => {
      committedSizes.delete(path);
      done();
    });
  });

  // Hold a partial line until the next chunk, including a trailing CR. A URL
  // or header can be split across arbitrary process writes.
  function consume(chunk: string, final = false): void {
    if (failed || ending) return;
    const text = pendingCR ? '\r' + chunk : chunk;
    pendingCR = !final && text.endsWith('\r');
    const rows = (pendingCR ? text.slice(0, -1) : text).split(/(\r\n?|\n)/);
    const lines: string[] = [];
    let output = '';
    for (let i = 0; i < rows.length; i += 2) {
      if (!oversize) {
        pending += rows[i];
        if (pending.length > MAX_LOG_ROW_BYTES) {
          oversize = true;
          pending = '';
        }
      }
      const separator = rows[i + 1];
      if (separator === undefined && (!final || (!pending && !oversize))) break;
      const line =
        oversize || Buffer.byteLength(pending) > MAX_LOG_ROW_BYTES
          ? '[oversize log row omitted]'
          : redactDiagnostic(pending);
      output += line + (separator ?? '');
      lines.push(line);
      oversize = false;
      pending = '';
    }
    if (!output) return;
    stream.write(output, (error) => {
      if (error || failed) return;
      size += Buffer.byteLength(output);
      committedSizes.set(path, size);
      try {
        notify({ logPath, lines, timestamp: new Date().toISOString(), endOffset: size });
      } catch {
        // The renderer may have closed since the write was queued. This
        // callback runs outside the media job's try/catch.
        console.warn('Unable to deliver the live diagnostic update.');
      }
    });
  }

  return {
    append: (chunk) => consume(chunk),
    close() {
      if (!ending) {
        consume('', true);
        ending = true;
        stream.end();
      }
      return closed;
    }
  };
}
