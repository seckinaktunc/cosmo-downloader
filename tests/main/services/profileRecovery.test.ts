import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WebContents } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { exportOptions } from '@shared/exportPreferences';
import { isHistoryEntryEditable } from '@shared/historyEntryCapabilities';
import type {
  DownloadHistoryEntry,
  DownloadStartRequest,
  DownloadProgress,
  IpcResult,
  QueueItem
} from '@shared/types';
import { HistoryService } from '@main/services/historyService';
import { QueueService } from '@main/services/queueService';
import type { DownloadService } from '@main/services/downloadService';
import { SettingsService, createResetPreferences } from '@main/services/settingsService';

vi.mock('electron', () => ({
  app: { getPath: () => '/downloads' },
  webContents: { getAllWebContents: () => [] }
}));

let directory: string;
const path = (name: string): string => join(directory, name);
const metadata = { url: 'https://example.invalid/source' };
const sender = { isDestroyed: () => false } as WebContents;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cosmo-restart-'));
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

it.each([1, 500, 501, 600, 5000])(
  'preserves %i mixed records, log and media through reset and two restarts',
  async (count) => {
    const limit = Math.max(count, 1000);
    const outputs = [path('first.mp4'), path('second.mp3'), path('old.log')];
    for (const file of outputs) writeFileSync(file, 'untouched');
    // Old profiles lack many current fields and have partial visibility options.
    writeFileSync(
      path('settings.json'),
      JSON.stringify({
        historyLimitItems: limit,
        historyRetentionDays: 90,
        logRetentionDays: 0,
        historyVisibility: { failed: false },
        speedLimitMbps: 12
      })
    );
    const stamp = Date.now();
    const records = Array.from({ length: count }, (_, index) => ({
      id: String(index),
      status: index % 3 ? 'completed' : 'failed',
      createdAt: new Date(stamp - index * 1000).toISOString(),
      exportSettings: { outputFormat: index % 2 ? 'mp3' : 'mp4', trimStartSeconds: index % 9 },
      outputPath: outputs[index % 2],
      metadata
    }));
    writeFileSync(path('history.json'), JSON.stringify(records));
    const signature = (
      row: Pick<DownloadHistoryEntry, 'id' | 'status' | 'outputPath' | 'exportSettings'>
    ): unknown[] => [
      row.id,
      row.status,
      row.outputPath,
      row.exportSettings.outputFormat,
      row.exportSettings.trimStartSeconds
    ];
    const expected = records.map((row) => [
      row.id,
      row.status,
      row.outputPath,
      row.exportSettings.outputFormat,
      row.exportSettings.trimStartSeconds
    ]);
    for (let run = 0; run < 3; run++) {
      const settings = new SettingsService(path('settings.json'));
      const history = new HistoryService(
        path('history.json'),
        () => settings.get().historyLimitItems,
        () => settings.get().historyVisibility
      );
      try {
        expect(history.enforceLimit()).toBe(false);
        history.expire(settings.get().historyRetentionDays!);
        if (run === 0) {
          const visibility = settings.get().historyVisibility;
          expect(visibility?.failed).toBe(false);
          const reset = createResetPreferences(settings.get(), {
            lastUsed: exportOptions(null),
            presets: []
          });
          await settings.update(reset.settings);
          // Reset restores default filters. Reselect the original filter and
          // compare visible IDs again after both reloads.
          expect(history.list({ offset: 0, limit: 1 }).totalCount).toBe(count);
          await settings.update({ historyVisibility: visibility });
        }
        expect(settings.get()).toMatchObject({
          historyLimitItems: limit,
          historyRetentionDays: 90,
          logRetentionDays: 0,
          speedLimitMbps: 0
        });
        expect(history.list({ offset: 0, limit: count }).entries.map((entry) => entry.id)).toEqual(
          records.filter((row) => row.status !== 'failed').map((row) => row.id)
        );
        expect(history.get().map(signature)).toEqual(expected);
        expect(outputs.map((file) => readFileSync(file, 'utf8'))).toEqual(
          Array(3).fill('untouched')
        );
      } finally {
        await Promise.all([history.dispose(), settings.dispose()]);
      }
    }
  },
  15000
);

it('normalizes mixed profiles twice, then resumes, retries, completes and expires only old rows', async () => {
  const settings = { ...createDefaultSettings(directory), removeCompletedItems: false };
  const now = Date.now();
  const common = {
    createdAt: new Date(now).toISOString(),
    metadata,
    settings,
    exportSettings: { outputFormat: 'mp3', videoCodec: 'unknown' }
  };
  const invalid = [{ id: 'bad', metadata: {} }, null];
  const historyRows = [
    { ...common, id: 'attempt', queueItemId: 'paused', status: 'started' },
    { ...common, id: 'attempt', status: 'completed' },
    { ...common, id: 'unknown', status: 'future' },
    { ...common, id: 'kept', status: 'completed' },
    {
      ...common,
      id: 'expired',
      status: 'completed',
      createdAt: new Date(now - 8 * 86400000).toISOString()
    },
    ...invalid
  ];
  const queueRows = [
    {
      ...common,
      id: 'paused',
      historyEntryId: 'attempt',
      status: 'active',
      progress: { percentage: 74 }
    },
    { ...common, id: 'paused', status: 'pending' },
    { ...common, id: 'unknown', status: 'future' },
    ...invalid
  ];
  writeFileSync(path('history.json'), JSON.stringify(historyRows));
  writeFileSync(path('queue.json'), JSON.stringify(queueRows));
  const output = path('saved.mp3');
  const start = vi
    .fn<
      (sender: WebContents, request: DownloadStartRequest) => Promise<IpcResult<DownloadProgress>>
    >()
    .mockResolvedValue({
      ok: true,
      data: { stage: 'completed', stageLabel: '', outputPath: output }
    })
    .mockResolvedValueOnce({ ok: false, error: { code: 'PROCESS_FAILED', message: 'forced' } });
  const download = { start } as unknown as DownloadService;
  const open = (): { queue: QueueService; history: HistoryService } => {
    const history = new HistoryService(path('history.json'));
    const queue = new QueueService(download, history, path('queue.json'), undefined, {
      getSettings: () => settings
    });
    return { history, queue };
  };
  let first: { queue: QueueItem[]; history: DownloadHistoryEntry[] } | undefined;
  for (let run = 0; run < 3; run++) {
    const { queue, history } = open();
    try {
      const restored = { queue: queue.getSnapshot().items, history: history.get() };
      expect(restored.queue.map((item) => item.status)).toEqual(['paused', 'paused']);
      expect(restored.queue.every((item) => item.progress == null)).toBe(true);
      expect(restored.history.map((item) => item.status)).toEqual([
        'cancelled',
        'failed',
        'completed',
        'completed'
      ]);
      expect(isHistoryEntryEditable(history.find('attempt')!.status)).toBe(true);
      expect(isHistoryEntryEditable(history.find('unknown')!.status)).toBe(true);
      expect(restored.history[0].metadata).toMatchObject({
        formats: [],
        fpsOptions: [],
        audioCodecs: [],
        videoCodecs: []
      });
      if (first) expect(restored).toEqual(first);
      else first = restored;
      if (run < 2) continue;
      queue.remove('unknown');
      queue.resume(sender);
      await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
      expect(queue.getSnapshot().items[0].status).toBe('failed');
      await queue.retry('paused');
      queue.start(sender);
      await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
      expect(start).toHaveBeenCalledTimes(2);
      for (const [, request] of start.mock.calls) {
        expect(request.metadata.formats).toEqual([]);
        expect(request.exportSettings).toMatchObject({ outputFormat: 'mp3', videoCodec: 'auto' });
      }
      expect(queue.getSnapshot().items[0].status).toBe('completed');
      history.expire(7, now);
    } finally {
      await Promise.all([queue.dispose(), history.dispose()]);
    }
  }
  const { queue, history } = open();
  try {
    const attempts = history.get().filter((row) => row.queueItemId === 'paused');
    expect(attempts.map((row) => row.status).sort()).toEqual(['cancelled', 'completed', 'failed']);
    expect(attempts.find((row) => row.status === 'completed')?.outputPath).toBe(output);
    expect(history.get()).toHaveLength(5);
    expect(history.find('expired')).toBeUndefined();
    expect(history.find('kept')?.status).toBe('completed');
    expect(history.find('unknown')?.status).toBe('failed');
    expect(queue.getSnapshot().items[0].status).toBe('completed');
    for (const [name, rows] of [
      ['queue', queueRows],
      ['history', historyRows]
    ] as const) {
      const backups = readdirSync(directory).filter((file) =>
        file.startsWith(name + '.json.corrupt-')
      );
      expect(backups).toHaveLength(1);
      expect(readFileSync(path(backups[0]), 'utf8')).toBe(JSON.stringify(rows));
    }
  } finally {
    await Promise.all([queue.dispose(), history.dispose()]);
  }
});

it('settles the queue after a failed history flush and retries the terminal state on shutdown', async () => {
  const history = new HistoryService(path('history.json'));
  await history.dispose();
  const outputPath = path('complete.mp4');
  const download = {
    start: async () => ({ ok: true, data: { stage: 'completed', stageLabel: '', outputPath } })
  } as unknown as DownloadService;
  const onProgress = vi.fn();
  const queue = new QueueService(download, history, path('queue.json'), undefined, { onProgress });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await queue.add({
      metadata: {
        ...metadata,
        title: 'video',
        requestId: 'video',
        formats: [],
        fpsOptions: [],
        containers: [],
        videoCodecs: [],
        audioCodecs: []
      },
      settings: createDefaultSettings(directory),
      exportSettings: DEFAULT_EXPORT_SETTINGS
    });
    vi.spyOn(history['persistence'], 'flushNow').mockRejectedValueOnce(Error('disk full'));
    queue.start(sender);
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    expect(onProgress).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ stage: 'completed', outputPath })
    );
    expect(queue.getSnapshot().items).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('History write failed'));
  } finally {
    warn.mockRestore();
    await Promise.all([queue.dispose(), history.dispose()]);
  }
  const restored = new HistoryService(path('history.json'));
  expect(restored.get()).toMatchObject([{ status: 'completed', outputPath }]);
  await restored.dispose();
});

it.each([0, 50, 299, 301])(
  'hands off the newest edit at %i ms and preserves it on restart',
  async (delay) => {
    const settings = { ...createDefaultSettings(directory), removeCompletedItems: false };
    const history = new HistoryService(path('history.json'));
    const finish = Promise.withResolvers<void>();
    const start = vi.fn(async (_sender: WebContents, request: DownloadStartRequest) => {
      if (request.metadata.requestId === 'one') await finish.promise;
      return { ok: true, data: { stage: 'completed', stageLabel: '' } };
    });
    const download = { start } as unknown as DownloadService;
    const queue = new QueueService(download, history, path('queue.json'), undefined, {
      getSettings: () => settings
    });
    try {
      for (const id of ['one', 'two']) {
        await queue.add({
          metadata: {
            ...metadata,
            title: id,
            requestId: id,
            formats: [],
            containers: [],
            videoCodecs: [],
            audioCodecs: [],
            fpsOptions: []
          },
          settings,
          exportSettings: DEFAULT_EXPORT_SETTINGS
        });
      }
      const second = queue.getSnapshot().items[1];
      queue.start(sender);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        for (const outputFormat of ['mp3', 'mp4', 'mp3'] as const) {
          expect(
            queue.updateExportSettings({
              itemId: second.id,
              exportSettings: {
                ...DEFAULT_EXPORT_SETTINGS,
                outputFormat,
                audioBitrate: outputFormat === 'mp3' ? 192 : 256,
                savePath: path('two.' + outputFormat)
              }
            }).ok
          ).toBe(true);
        }
        await vi.advanceTimersByTimeAsync(delay);
        finish.resolve();
      } finally {
        vi.useRealTimers();
      }
      await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
      expect(start.mock.calls.map(([, request]) => request.exportSettings.outputFormat)).toEqual([
        'mp4',
        'mp3'
      ]);
      expect(start.mock.calls[1][1].outputPath).toBe(path('two.mp3'));
      expect(start.mock.calls[1][1].exportSettings.audioBitrate).toBe(192);
      expect(
        queue.updateExportSettings({ itemId: second.id, exportSettings: DEFAULT_EXPORT_SETTINGS })
          .ok
      ).toBe(false);
    } finally {
      await Promise.all([queue.dispose(), history.dispose()]);
    }
    const restored = new HistoryService(path('history.json'));
    const reopened = new QueueService(download, restored, path('queue.json'), undefined, {
      getSettings: () => settings
    });
    try {
      const edited = reopened.getSnapshot().items[1];
      expect(edited.exportSettings.outputFormat).toBe('mp3');
      expect(edited.exportSettings.audioBitrate).toBe(192);
      expect(restored.find(edited.historyEntryId!)?.exportSettings).toEqual(edited.exportSettings);
      expect(restored.get()).toHaveLength(2);
    } finally {
      await Promise.all([reopened.dispose(), restored.dispose()]);
    }
  }
);
