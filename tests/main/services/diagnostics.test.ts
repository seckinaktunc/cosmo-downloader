import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { createLogWriter, getCommittedLogSize } from '@main/services/logWriter';
import { readDownloadLogTail, copyDownloadLog } from '@main/services/logService';
let dir: string, path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cosmo-log-privacy-'));
  path = join(dir, 'redacted.log');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

it('redacts split sensitive rows before writing, broadcasting or copying legacy logs', async () => {
  const lines: string[] = [];
  const writer = createLogWriter(path, (e) => lines.push(...e.lines));
  const chunks = [
    'Stage: fetching\nhtt',
    'ps://example.invalid/video?secret=123\nAuthoriz',
    'ation: Bearer abc\nC:\\Users\\sample\\video.mp4\n',
    '{"media":"private"}\n'
  ];
  for (const part of chunks) writer.append(part);
  await writer.close();
  const stored = readFileSync(path, 'utf8');
  expect(stored).toBe(lines.join('\n') + '\n');
  expect(stored).toContain('Stage: fetching');
  expect(stored).not.toMatch(/secret|sample|abc|private|example/);
  writeFileSync(path, chunks.join(''));
  const copy = vi.fn();
  await copyDownloadLog(dir, { logPath: path }, copy);
  expect(copy).toHaveBeenCalledWith(stored);
  expect(await readDownloadLogTail(dir, { logPath: path, before: null })).toMatchObject({
    ok: true,
    data: { content: stored }
  });
});

it('bounds legacy oversized rows and retains byte offsets for the previous page', async () => {
  writeFileSync(path, 'first\n' + 'x'.repeat(8 * 1024 * 1024) + '\n');
  expect(await readDownloadLogTail(dir, { logPath: path, before: null })).toMatchObject({
    ok: true,
    data: { content: '[oversize log row omitted]\n', startOffset: 6 }
  });
});

it('redacts complete rows before tail slicing and copies multiple Unicode pages in order', async () => {
  const prefix = 'text 😀\r\n'.repeat(60000);
  const url = 'https://example.invalid/' + 's'.repeat(50000);
  writeFileSync(path, prefix + url);
  const tail = await readDownloadLogTail(dir, { logPath: path, maxBytes: 32 });
  expect(tail).toMatchObject({ ok: true, data: { content: '[URL]' } });
  writeFileSync(path, prefix + url + '\r\n' + 'x'.repeat(8 * 1024 * 1024) + '\r\nlast');
  const copy = vi.fn();
  expect((await copyDownloadLog(dir, { logPath: path }, copy)).ok).toBe(true);
  expect(copy).toHaveBeenCalledWith(prefix + '[URL]\r\n[oversize log row omitted]\r\nlast');
});

it('handles asynchronous open failures and releases the live log', async () => {
  const broken = join(dir, 'missing', 'error.log');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const writer = createLogWriter(broken, vi.fn());
    writer.append('row\n');
    await writer.close();
    expect(getCommittedLogSize(broken)).toBeUndefined();
    expect(warning).toHaveBeenCalled();
  } finally {
    warning.mockRestore();
  }
});
