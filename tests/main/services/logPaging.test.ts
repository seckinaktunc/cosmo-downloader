import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compactDownloadLogFile } from '@main/services/logCompactionService';
import {
  copyDownloadLog,
  DEFAULT_LOG_TAIL_BYTES,
  latestMediaLog,
  readDownloadLogTail
} from '@main/services/logService';
import { createLogWriter } from '@main/services/logWriter';
import type { DownloadLogAppend, DownloadLogReadResult } from '@shared/types';

let directory: string;
let logsDirectory: string;
let logPath: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cosmo-log-page-'));
  logsDirectory = join(directory, 'logs');
  mkdirSync(logsDirectory);
  logPath = join(logsDirectory, 'download.log');
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

async function read(before: number | null, maxBytes: number): Promise<DownloadLogReadResult> {
  const result = await readDownloadLogTail(logsDirectory, { logPath, before, maxBytes });
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

describe('paged log reads', () => {
  it('uses file modification times across queue and full history, ignoring orphan logs and missing files', async () => {
    const metadata = {
      requestId: 'one',
      title: 'One',
      url: 'https://example.test/one',
      containers: [],
      videoCodecs: [],
      audioCodecs: [],
      fpsOptions: [],
      formats: []
    };
    const queuePath = join(logsDirectory, 'queued.log');
    writeFileSync(logPath, 'history');
    writeFileSync(queuePath, 'queue');
    utimesSync(queuePath, 100, 100);
    utimesSync(logPath, 200, 200);
    writeFileSync(join(logsDirectory, 'clipboard-prefetch.log'), 'unrelated');
    const queue = [{ metadata, logPath: queuePath, updatedAt: new Date().toISOString() }];
    const history = [
      ...Array.from({ length: 70 }, (_, i) => ({
        metadata,
        logPath: join(logsDirectory, i + '.log')
      })),
      { metadata, logPath }
    ];
    expect(await latestMediaLog(logsDirectory, queue, history)).toEqual({
      source: 'history',
      title: metadata.title,
      logPath
    });
    utimesSync(queuePath, 300, 300);
    expect(await latestMediaLog(logsDirectory, queue, history)).toEqual({
      source: 'queue',
      title: metadata.title,
      logPath: queuePath
    });
    expect(await latestMediaLog(logsDirectory, [], [])).toBeNull();
  });

  it('walks backwards through whole UTF-8 rows and preserves every line ending', async () => {
    const rows = ['零\n', '\r\n', 'şğ🙂\r', '💾\r\n', 'last line'];
    const file = rows.join('');
    writeFileSync(logPath, file);

    for (let maxBytes = 1; maxBytes <= Buffer.byteLength(file); maxBytes++) {
      let before: number | null = null;
      let content = '';
      do {
        const page = await read(before, maxBytes);
        const expectedEnd = before ?? Buffer.byteLength(file);
        expect(page.startOffset).toBeLessThan(expectedEnd);
        expect(page.bytesRead).toEqual(Buffer.byteLength(page.content));
        expect(page.startOffset).toBe(expectedEnd - page.bytesRead);
        expect(page.truncated).toBe(page.startOffset !== 0);
        content = page.content + content;
        expect(rows.some((_, index) => rows.slice(index).join('') === content)).toBe(true);
        before = page.startOffset!;
      } while (before > 0);
      expect(content).toBe(file);
    }
  });

  it('loads a row larger than the old tail limit without splitting it or skipping its neighbors', async () => {
    const longRow = '🔍'.repeat(90000) + '\n';
    writeFileSync(logPath, 'first\n' + longRow + 'end\n');
    const newest = await read(null, 1024);
    expect(newest.content).toBe('end\n');
    const middle = await read(newest.startOffset!, 1024);
    expect(middle.content).toBe(longRow);
    expect(middle.startOffset).toBe(6);
    expect(await read(6, 1024)).toMatchObject({ content: 'first\n', startOffset: 0 });
  });

  it('keeps a page cursor stable when more rows arrive', async () => {
    writeFileSync(logPath, 'one\ntwo\n');
    const newest = await read(null, 4);
    expect(newest).toMatchObject({ content: 'two\n', startOffset: 4, size: 8 });
    appendFileSync(logPath, 'three\n');
    expect(await read(newest.startOffset!, 4)).toMatchObject({ content: 'one\n', startOffset: 0 });
    expect(await read(0, 4)).toMatchObject({ content: '', startOffset: 0 });
  });

  it('handles empty files and rejects offsets inside a character, CRLF, or outside the file', async () => {
    writeFileSync(logPath, '');
    expect(await read(null, 4)).toMatchObject({ content: '', startOffset: 0, bytesRead: 0 });
    writeFileSync(logPath, '📄\r\nend');
    for (const before of [-1, 1.5, 2, 5, 100, NaN]) {
      expect(await readDownloadLogTail(logsDirectory, { logPath, before })).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' }
      });
    }
  });

  it('publishes exactly the complete rows visible to a concurrent read', async () => {
    const events: DownloadLogAppend[] = [];
    const pending: Promise<DownloadLogReadResult>[] = [];
    const writer = createLogWriter(logPath, (append) => {
      events.push(append);
      pending.push(read(null, 256));
    });
    expect((await read(null, 256)).content).toBe('');
    writer.append('α\nbet');
    writer.append('a\r');
    writer.append('\n猫\rnext');
    await writer.close();
    const snapshots = await Promise.all(pending);
    expect(events.map((event) => event.lines)).toEqual([['α'], ['beta', '猫'], ['next']]);
    expect(snapshots.map((snapshot) => snapshot.content)).toEqual([
      'α\n',
      'α\nbeta\r\n猫\r',
      'α\nbeta\r\n猫\rnext'
    ]);
    expect(snapshots.map((snapshot) => snapshot.size)).toEqual(
      events.map((event) => event.endOffset)
    );
  });

  it('emits a large split metadata row just once and flushes a terminal CR', async () => {
    const events: DownloadLogAppend[] = [];
    const writer = createLogWriter(logPath, (event) => events.push(event));
    const fragment = '🔍'.repeat(2048);
    for (let i = 0; i < 40; i++) writer.append(fragment);
    writer.append('\r');
    await writer.close();
    const longRow = fragment.repeat(40);
    expect(events.map((event) => event.lines)).toEqual([[longRow]]);
    expect(events[0].endOffset).toBe(Buffer.byteLength(longRow) + 1);
    expect((await read(null, 1024)).content).toBe(longRow + '\r');
  });

  it('invalidates old offsets only when completion compacts a log', async () => {
    writeFileSync(logPath, 'start\ncosmo-download|1%\ncosmo-download|2%\nend\n');
    expect(await compactDownloadLogFile(logPath)).toBe(true);
    expect((await read(null, 128)).content).toBe('start\ncosmo-download|2%\nend\n');
    expect(await compactDownloadLogFile(logPath)).toBe(false);
  });
});

describe('copyDownloadLog', () => {
  it('copies the entire file verbatim, including rows outside the loaded page', async () => {
    const content = 'α\r\n'.repeat(DEFAULT_LOG_TAIL_BYTES / 2) + 'end';
    writeFileSync(logPath, content);
    expect((await read(null, 1024)).truncated).toBe(true);
    const copy = vi.fn();
    expect(await copyDownloadLog(logsDirectory, { logPath }, copy)).toEqual({
      ok: true,
      data: null
    });
    expect(copy).toHaveBeenCalledExactlyOnceWith(content);
  });

  it('blocks ordinary and linked paths outside the logs folder for both actions', async () => {
    const outside = join(directory, 'outside');
    mkdirSync(outside);
    const link = join(logsDirectory, 'link');
    symlinkSync(outside, link, 'junction');
    try {
      writeFileSync(join(outside, 'other.log'), 'private');
      const copy = vi.fn();
      for (const base of [outside, link]) {
        const request = { logPath: join(base, 'other.log') };
        const invalid = { ok: false, error: { code: 'VALIDATION_ERROR' } };
        expect(await readDownloadLogTail(logsDirectory, request)).toMatchObject(invalid);
        expect(await copyDownloadLog(logsDirectory, request, copy)).toMatchObject(invalid);
      }
      expect(copy).not.toHaveBeenCalled();
    } finally {
      unlinkSync(link);
    }
  });
});
