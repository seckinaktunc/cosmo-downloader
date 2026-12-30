import { redactLog, MAX_LOG_ROW_BYTES } from './diagnostics';
import { realpathSync, statSync } from 'fs';
import { lstat, open, type FileHandle } from 'fs/promises';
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

async function readBytes(fd: FileHandle, start: number, end: number): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(end - start);
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead: bytes } = await fd.read(
      buffer,
      offset,
      buffer.length - offset,
      start + offset
    );
    if (!bytes) throw new Error('Log changed while reading.');
    offset += bytes;
  }
  return buffer;
}

const CR = 13;
const LF = 10;

async function findRows(
  fd: FileHandle,
  end: number,
  maxBytes: number
): Promise<{ start: number; bytes?: Buffer }> {
  if (end <= maxBytes) return { start: 0 };
  let start = end - maxBytes - 1;
  const page = await readBytes(fd, start, end);
  const firstBreak = page.findIndex((byte) => byte === CR || byte === LF);
  if (firstBreak >= 0) {
    const crlf = page[firstBreak] === CR && page[firstBreak + 1] === LF;
    const firstRow = firstBreak + (crlf ? 2 : 1);
    // The complete rows are already resident. Do not read them a second
    // time, especially when copying a log one page at a time.
    if (firstRow < page.length) return { start: start + firstRow, bytes: page.subarray(firstRow) };
  }
  // Find a complete legacy row without ever allocating a row-sized buffer.
  while (start > 0) {
    const previous = Math.max(0, start - 64 * 1024);
    const chunk = await readBytes(fd, previous, start);
    const lastBreak = Math.max(chunk.lastIndexOf(CR), chunk.lastIndexOf(LF));
    if (lastBreak >= 0) return { start: previous + lastBreak + 1 };
    start = previous;
  }
  return { start: 0 };
}

// Redact a whole row before taking a bounded tail, even for callers that
// omit a cursor. Never let a partial URL or header cross the IPC boundary.
async function readPage(
  fd: FileHandle,
  end: number,
  limit: number
): Promise<{ start: number; content: string }> {
  const { start, bytes } = await findRows(fd, end, limit);
  if (end - start > MAX_LOG_ROW_BYTES) {
    const tail = (await readBytes(fd, end - 2, end)).toString('utf8');
    const separator = tail.match(/(?:\r\n|\r|\n)$/)?.[0] ?? '';
    return { start, content: '[oversize log row omitted]' + separator };
  }
  return {
    start,
    content: redactLog((bytes ?? (await readBytes(fd, start, end))).toString('utf8'))
  };
}

export async function readDownloadLogTail(
  logsDirectory: string,
  request: DownloadLogReadRequest
): Promise<IpcResult<DownloadLogReadResult>> {
  try {
    const resolved = resolveLogFile(logsDirectory, request);
    if (!resolved.ok) return resolved;
    const { logPath, file, updatedAt } = resolved.data;
    const paged = request.before !== undefined;
    const committed = getCommittedLogSize(logPath);
    const size = committed ?? resolved.data.size;
    const end = request.before ?? size;
    if (!Number.isSafeInteger(end) || end < 0 || end > size) {
      return fail('VALIDATION_ERROR', 'Invalid log page offset.');
    }

    const maxBytes = getRequestedByteCount(request.maxBytes);
    let content = '';
    let startOffset = 0;
    if (end > 0) {
      const fd = await open(file, 'r');
      try {
        if (end < size) {
          const [last, next] = await readBytes(fd, end - 1, end + 1);
          if (last !== LF && (last !== CR || next === LF)) {
            return fail('VALIDATION_ERROR', 'Log page offset must be a row boundary.');
          }
        }
        const page = await readPage(fd, end, maxBytes);
        startOffset = page.start;
        content = page.content;
        if (!paged && end - startOffset > maxBytes) {
          startOffset = end - maxBytes;
          const bytes = Buffer.from(content);
          if (bytes.length > maxBytes) {
            let offset = bytes.length - maxBytes;
            // Legacy callers may request a byte-limited tail in the middle of a
            // multibyte code point. Skip continuation bytes rather than emitting U+FFFD.
            while ((bytes[offset] & 0xc0) === 0x80) offset++;
            startOffset += offset - (bytes.length - maxBytes);
            content = bytes.subarray(offset).toString('utf8');
          }
        }
      } finally {
        await fd.close();
      }
    }

    return ok({
      logPath,
      content,
      size,
      bytesRead: end - startOffset,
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
  writeText: (content: string) => void | Promise<void>
): Promise<IpcResult<null>> {
  try {
    const resolved = resolveLogFile(logsDirectory, request);
    if (!resolved.ok) return resolved;
    // Electron's clipboard needs a single string. Retain only redacted
    // pages, yielding between reads instead of parsing the entire file at once.
    const { logPath, file, size } = resolved.data;
    let end = getCommittedLogSize(logPath) ?? size;
    const pages: string[] = [];
    const fd = await open(file, 'r');
    try {
      while (end > 0) {
        const page = await readPage(fd, end, DEFAULT_LOG_TAIL_BYTES);
        pages.push(page.content);
        end = page.start;
      }
    } finally {
      await fd.close();
    }
    await writeText(pages.reverse().join(''));
    return ok(null);
  } catch {
    return fail('PROCESS_FAILED', 'Unable to copy the log file.');
  }
}
