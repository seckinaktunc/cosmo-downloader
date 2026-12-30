import {
  createWriteStream,
  existsSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
  appendFileSync,
  truncateSync,
  type WriteStream
} from 'fs';
import { open, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { copyDownloadLog, readDownloadLogTail } from '@main/services/logService';
import { createLogWriter, getCommittedLogSize } from '@main/services/logWriter';
import { expireLogs } from '@main/services/logRetention';
import { compactDownloadLogFile } from '@main/services/logCompactionService';

vi.mock('fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('fs')>();
  return { ...fs, createWriteStream: vi.fn(fs.createWriteStream) };
});
vi.mock('fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('fs/promises')>();
  return { ...fs, open: vi.fn(fs.open), unlink: vi.fn(fs.unlink) };
});

let directory: string;
let logPath: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cosmo-log-fault-'));
  logPath = join(directory, 'fixture.log');
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

it.each(['ENOSPC', 'EIO', 'EACCES'])(
  'drains a failed %s write before releasing the log for reuse',
  async (code) => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const release = Promise.withResolvers<void>();
    const failing = new Writable({
      write(_content, _encoding, callback) {
        callback(Object.assign(new Error('PRIVATE_PATH'), { code }));
      },
      destroy(error, callback) {
        void release.promise.then(() => callback(error));
      }
    });
    vi.mocked(createWriteStream).mockReturnValueOnce(failing as WriteStream);
    const notify = vi.fn();
    const writer = createLogWriter(logPath, notify);
    writer.append('test\n');
    const close = writer.close();
    expect(writer.close()).toBe(close);
    expect(getCommittedLogSize(logPath)).toBe(0);
    release.resolve();
    await close;
    writer.append('late\n');
    expect(notify).not.toHaveBeenCalled();
    expect(getCommittedLogSize(logPath)).toBeUndefined();
    expect(warning).toHaveBeenCalledOnce();
    expect(JSON.stringify(warning.mock.calls)).not.toContain('PRIVATE_PATH');
    const next = createLogWriter(logPath, notify);
    next.append('ok\n');
    await next.close();
    expect(notify).toHaveBeenCalledOnce();
  }
);

it('survives a disappearing renderer between scheduling and committing a log event', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const writer = createLogWriter(logPath, () => {
    throw Error('PRIVATE_RENDERER');
  });
  writer.append('ok\n');
  await writer.close();
  expect(getCommittedLogSize(logPath)).toBeUndefined();
  expect(warning).toHaveBeenCalledExactlyOnceWith('Unable to deliver the live diagnostic update.');
  expect(await readDownloadLogTail(directory, { logPath })).toMatchObject({
    ok: true,
    data: { content: 'ok\n' }
  });
});

it('continues expiry and retries a denied deletion at the next pass', async () => {
  const paths = [logPath, join(directory, 'other.log')];
  for (const path of paths) {
    writeFileSync(path, 'stale');
    utimesSync(path, 1, 1);
  }
  vi.mocked(unlink).mockRejectedValueOnce(Object.assign(Error('PRIVATE_PATH'), { code: 'EACCES' }));
  await expireLogs(directory, 7);
  expect(paths.filter(existsSync)).toHaveLength(1);
  await expireLogs(directory, 7);
  expect(paths.filter(existsSync)).toHaveLength(0);
});

it.each(['append', 'truncate', 'failure'])(
  'keeps a single committed snapshot during a delayed read with %s',
  async (mode) => {
    const original = '世界\r\n'.repeat(48000);
    writeFileSync(logPath, original);
    const handle = await open(logPath, 'r');
    const read = handle.read.bind(handle);
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    vi.spyOn(handle, 'read').mockImplementationOnce(async (...args) => {
      entered.resolve();
      await resume.promise;
      if (mode === 'failure') throw Error('PRIVATE_PATH');
      return read(...args);
    });
    vi.mocked(open).mockResolvedValueOnce(handle);
    const write = vi.fn();
    const copy = copyDownloadLog(directory, { logPath }, write);
    await entered.promise;
    expect(write).not.toHaveBeenCalled();
    if (mode === 'append') appendFileSync(logPath, 'later\n');
    if (mode === 'truncate') truncateSync(logPath, 3);
    resume.resolve();
    const result = await copy;
    expect(handle.fd).toBe(-1);
    if (mode === 'append') {
      expect(result.ok).toBe(true);
      expect(write).toHaveBeenCalledExactlyOnceWith(original);
    } else {
      expect(result).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
      expect(JSON.stringify(result)).not.toContain('PRIVATE_PATH');
      expect(write).not.toHaveBeenCalled();
    }
  }
);

it('never splits a character in a legacy byte-limited tail', async () => {
  writeFileSync(logPath, 'prefix🙂ä');
  for (let maxBytes = 1; maxBytes < 7; maxBytes++) {
    const result = await readDownloadLogTail(directory, { logPath, maxBytes });
    if (!result.ok) throw Error(result.error.message);
    expect(result.data.content).not.toContain('�');
    expect(Buffer.byteLength(result.data.content)).toBeLessThanOrEqual(maxBytes);
    expect(result.data.bytesRead).toBe(Buffer.byteLength(result.data.content));
  }
});

it('isolates simultaneous writer completions, compactions and Unicode copies', async () => {
  await Promise.all(
    Array.from({ length: 5 }, async (_, i) => {
      const path = join(directory, 'parallel-' + i + '.log');
      const writer = createLogWriter(path, vi.fn());
      const row = ('مرحبا世界-' + i).repeat(4096);
      writer.append(row + '\ncosmo-download|1%\n');
      writer.append('cosmo-download|100%\nhttps://example.test/PRIVATE_' + i + '\n');
      await writer.close();
      expect(await compactDownloadLogFile(path)).toBe(true);
      const copy = vi.fn();
      expect((await copyDownloadLog(directory, { logPath: path }, copy)).ok).toBe(true);
      expect(copy).toHaveBeenCalledExactlyOnceWith(row + '\ncosmo-download|100%\n[URL]\n');
      expect(getCommittedLogSize(path)).toBeUndefined();
    })
  );
});
