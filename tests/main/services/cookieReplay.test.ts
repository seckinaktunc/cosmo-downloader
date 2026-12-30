import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { WebContents } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BinaryService } from '@main/services/binaryService';
import { DownloadService } from '@main/services/downloadService';
import { HistoryService } from '@main/services/historyService';
import { QueueService } from '@main/services/queueService';
import { spawnProcess } from '@main/utils/process';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';

vi.mock('electron', () => ({
  app: { getPath: () => directory },
  webContents: { getAllWebContents: () => [] },
  Notification: { isSupported: () => false }
}));
vi.mock('@main/utils/process', () => ({ spawnProcess: vi.fn() }));

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cosmo-replay-'));
  vi.mocked(spawnProcess).mockImplementation(() => {
    // The command has been assembled in full, but must never read a browser profile.
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough()
    });
    queueMicrotask(() => child.emit('close', 1));
    return child as unknown as ReturnType<typeof spawnProcess>;
  });
});
afterEach(() => {
  vi.clearAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

it('redacts interleaved and oversized transfer diagnostics before truncation', async () => {
  const sender = { isDestroyed: () => false, send: vi.fn() };
  const download = new DownloadService({
    getPaths: () => ({ ytdlp: 'fixture', deno: 'deno', ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' })
  } as BinaryService);
  const onProgress = vi.fn();
  const task = download.start(
    sender as unknown as WebContents,
    {
      settings: createDefaultSettings(directory),
      metadata: {
        requestId: 'req',
        url: 'https://example.test/clip',
        title: 'fixture',
        formats: [],
        containers: [],
        videoCodecs: [],
        audioCodecs: [],
        fpsOptions: []
      },
      exportSettings: DEFAULT_EXPORT_SETTINGS
    },
    { onProgress }
  );
  const child = vi.mocked(spawnProcess).mock.results[0].value;
  child.stderr.write('Autho\u001b[31mrization: split-');
  child.stdout.write('warning\n');
  child.stderr.write('PRIVATE_HEADER\n');
  child.stdout.write('https://example.test/' + 'x'.repeat(70000) + 'PRIVATE_OUTPUT');
  child.stdout.write('tail\n');
  child.stderr.write('ERROR: bad https://example.test/' + 'x'.repeat(40000) + 'PRIVATE_LINK');
  const result = await task;
  if (result.ok || !result.error.details) throw Error('Missing fixture log');
  expect(result.error.message).toBe('ERROR: bad [URL]');
  const disk = readFileSync(result.error.details, 'utf8');
  expect(disk).toContain('warning');
  expect(disk).toContain('[oversize log row omitted]');
  expect(JSON.stringify([result, onProgress.mock.calls, disk])).not.toContain('PRIVATE_');
});

it.each([
  ['firefox', 'none', []],
  ['none', 'firefox', []],
  ['firefox', 'chrome', []],
  ['firefox', 'firefox', ['firefox']]
] as const)(
  'honors saved %s and current %s consent on queue restart and history replay',
  async (saved, current, expected) => {
    const settings = createDefaultSettings(directory);
    const sender = { isDestroyed: () => false, send: vi.fn() } as unknown as WebContents;
    const historyPath = join(directory, 'history.json');
    const queuePath = join(directory, 'queue.json');
    const row = {
      id: 'sample',
      metadata: {
        requestId: 'req',
        url: 'https://example.test/item',
        title: 'fixture',
        formats: []
      },
      settings: { ...settings, cookiesBrowser: saved },
      exportSettings: DEFAULT_EXPORT_SETTINGS
    };
    writeFileSync(historyPath, JSON.stringify([{ ...row, status: 'failed' }]));
    writeFileSync(queuePath, JSON.stringify([{ ...row, status: 'pending' }]));
    const history = new HistoryService(historyPath);
    const download = new DownloadService({
      getPaths: () => ({ ytdlp: 'fixture', deno: 'deno', ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' })
    } as BinaryService);
    const getSettings = (): typeof settings => ({ ...settings, cookiesBrowser: current });
    const queue = new QueueService(download, history, queuePath, undefined, { getSettings });
    try {
      expect((await queue.addFromHistory(history.find(row.id)!)).ok).toBe(true);
      queue.start(sender);
      await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
      const jobs = vi.mocked(spawnProcess).mock.calls.map(([tool, args]) => {
        expect(tool).toBe('fixture');
        return args.flatMap((arg, i) => (arg === '--cookies-from-browser' ? [args[i + 1]] : []));
      });
      expect(jobs).toEqual([expected, expected]);
    } finally {
      await queue.stopAndWait();
      await queue.dispose();
      await history.dispose();
    }
  }
);
