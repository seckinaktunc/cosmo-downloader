import { closeSync, openSync, readSync, realpathSync, statSync } from 'fs';
import { lstat, readFile } from 'fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'path';
import type {
  DownloadLogReadRequest,
  DownloadLogReadResult,
  DownloadLogRequest,
  IpcResult,
  MediaLogSource,
  VideoMetadata
} from '../../shared/types';
import { fail, ok } from '../utils/ipcResult';
import { getCommittedLogSize } from './logWriter';

export const DEFAULT_LOG_TAIL_BYTES = 256 * 1024;

type LogRecord = { metadata: VideoMetadata; logPath?: string };

// Use the unfiltered records so paging and visibility preferences don't decide which log
// is newest. Unrelated clipboard prefetch logs have no user-facing record.
export async function latestMediaLog(
  logsDirectory: string,
  queue: LogRecord[],
  history: LogRecord[]
): Promise<MediaLogSource | null> {
  const root = resolve(logsDirectory);
  const candidates = new Map<string, MediaLogSource>();
  for (const [source, entries] of [
    ['history', history],
    ['queue', queue]
  ] as const) {
    for (const { metadata, logPath } of entries) {
      const path = logPath || metadata.fetchLogPath;
      if (typeof path !== 'string' || dirname(resolve(path)) !== root || candidates.has(path))
        continue;
      candidates.set(path, { source, title: metadata.title, logPath: path });
    }
  }

  // Editing export settings changes the record timestamp but leaves the log untouched.
  // Limit concurrent stat calls even when the entire history is retained.
  let latest: MediaLogSource | null = null;
  let newestTime = -Infinity;
  const files = [...candidates.values()];
  for (let offset = 0; offset < files.length; offset += 64) {
    const batch = files.slice(offset, offset + 64);
    const stats = await Promise.all(batch.map((file) => lstat(file.logPath).catch(() => null)));
    for (const [i, stat] of stats.entries()) {
      if (stat?.isFile() && stat.mtimeMs > newestTime) {
        latest = batch[i];
        newestTime = stat.mtimeMs;
      }
    }
  }
  return latest;
}

function getRequestedByteCount(maxBytes: number | undefined): number {
  if (maxBytes == null || !Number.isFinite(maxBytes)) {
    return DEFAULT_LOG_TAIL_BYTES;
  }

  return Math.min(DEFAULT_LOG_TAIL_BYTES, Math.max(1, Math.floor(maxBytes)));
}

function isInsideDirectory(directory: string, target: string): boolean {
  const relativePath = relative(directory, target);
  return (
    relativePath !== '' &&
    relativePath !== '..' &&
    !relativePath.startsWith(`..${sep}`) &&
    !isAbsolute(relativePath)
  );
}

function resolveLogFile(
  logsDirectory: string,
  request: DownloadLogRequest
): IpcResult<{ logPath: string; file: string; size: number; updatedAt?: string }> {
  if (typeof request?.logPath !== 'string' || !request.logPath.trim()) {
    return fail('VALIDATION_ERROR', 'Log path is required.');
  }

  const root = resolve(logsDirectory);
  const logPath = resolve(request.logPath);
  if (!isInsideDirectory(root, logPath)) {
    return fail('VALIDATION_ERROR', 'Log path is outside the logs directory.');
  }

  const stats = statSync(logPath, { throwIfNoEntry: false });
  if (!stats) {
    // The first fetch event can precede the write stream's open callback.
    if (getCommittedLogSize(logPath) === 0) return ok({ logPath, file: logPath, size: 0 });
    return fail('NOT_FOUND', 'Log file was not found.');
  }

  if (!stats.isFile()) {
    return fail('VALIDATION_ERROR', 'Log path is not a file.');
  }

  const file = realpathSync(logPath);
  if (!isInsideDirectory(realpathSync(root), file)) {
    return fail('VALIDATION_ERROR', 'Log path is outside the logs directory.');
  }
  return ok({ logPath, file, size: stats.size, updatedAt: stats.mtime.toISOString() });
}

function readBytes(fd: number, start: number, end: number): Buffer {
  const buffer = Buffer.allocUnsafe(end - start);
  let offset = 0;
  while (offset < buffer.length) {
    const bytes = readSync(fd, buffer, offset, buffer.length - offset, start + offset);
    if (!bytes) throw new Error('Log changed while reading.');
    offset += bytes;
  }
  return buffer;
}

const CR = 13;
const LF = 10;

function readRows(fd: number, end: number, maxBytes: number): Buffer {
  if (end <= maxBytes) return readBytes(fd, 0, end);

  // Include one byte before the page to recognize an exact row boundary.
  // Both CR and LF are single bytes that never occur inside a UTF-8 code point.
  let start = end - maxBytes - 1;
  const page = readBytes(fd, start, end);
  const firstBreak = page.findIndex((byte) => byte === LF || byte === CR);
  if (firstBreak >= 0) {
    const crlf = page[firstBreak] === CR && page[firstBreak + 1] === LF;
    const firstRow = firstBreak + (crlf ? 2 : 1);
    if (firstRow < page.length) return page.subarray(firstRow);
  }

  // A single long row can exceed the page budget. Return it whole so the
  // next cursor always moves back and copying the row needs no extra reads.
  while (start > 0) {
    const previous = Math.max(0, start - 64 * 1024);
    const chunk = readBytes(fd, previous, start);
    const lastBreak = Math.max(chunk.lastIndexOf(LF), chunk.lastIndexOf(CR));
    if (lastBreak >= 0) return readBytes(fd, previous + lastBreak + 1, end);
    start = previous;
  }
  return readBytes(fd, 0, end);
}

export function readDownloadLogTail(
  logsDirectory: string,
  request: DownloadLogReadRequest
): IpcResult<DownloadLogReadResult> {
  try {
    const resolved = resolveLogFile(logsDirectory, request);
    if (!resolved.ok) return resolved;
    const { logPath, file, updatedAt } = resolved.data;
    const paged = request.before !== undefined;
    const committed = paged ? getCommittedLogSize(logPath) : undefined;
    const size = committed ?? resolved.data.size;
    const end = request.before ?? size;
    if (!Number.isSafeInteger(end) || end < 0 || end > size) {
      return fail('VALIDATION_ERROR', 'Invalid log page offset.');
    }

    const maxBytes = getRequestedByteCount(request.maxBytes);
    let page: Buffer = Buffer.alloc(0);
    if (end > 0) {
      const fd = openSync(file, 'r');
      try {
        if (end < size) {
          const [last, next] = readBytes(fd, end - 1, end + 1);
          if (last !== LF && (last !== CR || next === LF)) {
            return fail('VALIDATION_ERROR', 'Log page offset must be a row boundary.');
          }
        }
        page = paged
          ? readRows(fd, end, maxBytes)
          : readBytes(fd, Math.max(0, end - maxBytes), end);
      } finally {
        closeSync(fd);
      }
    }

    const startOffset = end - page.length;
    return ok({
      logPath,
      content: page.toString('utf8'),
      size,
      bytesRead: page.length,
      truncated: startOffset > 0,
      startOffset,
      updatedAt
    });
  } catch {
    return fail('PROCESS_FAILED', 'Unable to read the log file.');
  }
}

export async function copyDownloadLog(
  logsDirectory: string,
  request: DownloadLogRequest,
  writeText: (content: string) => void
): Promise<IpcResult<null>> {
  try {
    const resolved = resolveLogFile(logsDirectory, request);
    if (!resolved.ok) return resolved;
    writeText(await readFile(resolved.data.file, 'utf8'));
    return ok(null);
  } catch {
    return fail('PROCESS_FAILED', 'Unable to copy the log file.');
  }
}
