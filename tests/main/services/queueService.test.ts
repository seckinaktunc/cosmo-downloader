import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import type { WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { IPC_CHANNELS } from '@shared/ipc';
import type {
  AppSettings,
  DownloadProgress,
  ExportSettings,
  IpcResult,
  QueueItem,
  QueueSnapshot,
  VideoMetadata
} from '@shared/types';
import type { DownloadService } from '@main/services/downloadService';
import type { HistoryService } from '@main/services/historyService';
import { QueueService } from '@main/services/queueService';

const { mockQueueWebContents } = vi.hoisted(() => ({
  mockQueueWebContents: [] as Array<{ isDestroyed: () => boolean; send: ReturnType<typeof vi.fn> }>
}));

vi.mock('electron', () => ({
  app: {
    getPath: () => ''
  },
  dialog: {
    showSaveDialog: vi.fn()
  },
  webContents: {
    getAllWebContents: () => mockQueueWebContents
  }
}));

const { dialog } = await import('electron');
const tempDirs: string[] = [];
const services: QueueService[] = [];

const settings: AppSettings = {
  hardwareAcceleration: true,
  automaticUpdates: true,
  createFolderPerDownload: false,
  defaultDownloadLocation: '/downloads',
  lastDownloadDirectory: '/downloads',
  interfaceLanguage: 'en_US',
  cookiesBrowser: 'none',
  alwaysOnTop: false,
  compactMode: false,
  clipboardPrefetchEnabled: true,
  cacheLimitMb: 50,
  historyLimitItems: 500,
  preferencesSectionsExpanded: {
    general: true,
    metadata: true
  }
};

function metadata(title: string): VideoMetadata {
  return {
    requestId: title,
    url: `https://example.com/${title}`,
    title,
    containers: [],
    videoCodecs: [],
    audioCodecs: [],
    fpsOptions: [],
    formats: []
  };
}

function createQueueService(): QueueService {
  const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
  tempDirs.push(directory);
  const service = new QueueService(
    {} as DownloadService,
    {} as HistoryService,
    join(directory, 'queue.json')
  );
  services.push(service);
  return service;
}

function queueItem(id: string, status: QueueItem['status']): QueueItem {
  return {
    id,
    metadata: metadata(id),
    exportSettings: DEFAULT_EXPORT_SETTINGS,
    settings,
    status,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

afterEach(async () => {
  await Promise.allSettled(services.splice(0).map((service) => service.dispose()));
  mockQueueWebContents.length = 0;
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

describe('QueueService download preferences', () => {
  const sender = { isDestroyed: () => false } as WebContents;
  const finished: IpcResult<DownloadProgress> = {
    ok: true,
    data: { stage: 'completed', stageLabel: 'Completed', percentage: 100, outputPath: 'saved.mp4' }
  };

  function recordSnapshots(): QueueSnapshot[] {
    const snapshots: QueueSnapshot[] = [];
    mockQueueWebContents.push({
      isDestroyed: () => false,
      send: vi.fn((channel: string, snapshot: QueueSnapshot) => {
        if (channel === IPC_CHANNELS.queue.snapshot) snapshots.push(snapshot);
      })
    });
    return snapshots;
  }

  function parallelQueue(overrides: Partial<AppSettings> = {}): {
    queue: QueueService;
    path: string;
    settings: AppSettings;
    add: (name: string) => Promise<void>;
    finish: (id: string) => void;
    fail: (id: string) => void;
    download: { start: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> };
    onActivityChange: ReturnType<typeof vi.fn>;
    onProgress: ReturnType<typeof vi.fn>;
    history: HistoryService;
  } {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-parallel-'));
    tempDirs.push(directory);
    const path = join(directory, 'queue.json');
    const live = { ...settings, simultaneousDownloads: 2, ...overrides };
    const history = {
      addStarted: vi.fn((item: QueueItem) => ({ id: item.id })),
      find: vi.fn(),
      update: vi.fn()
    } as unknown as HistoryService;
    const pending = new Map<string, (value: IpcResult<DownloadProgress>) => void>();
    const download = {
      start: vi.fn(
        (_sender, _request, options) =>
          new Promise<IpcResult<DownloadProgress>>((resolve) => {
            pending.set(options.queueItemId, resolve);
            options.onProgress({ stage: 'downloading', stageLabel: 'Downloading', percentage: 10 });
          })
      ),
      cancel: vi.fn((id: string) =>
        pending.get(id)?.({ ok: false, error: { code: 'CANCELLED', message: 'Cancelled' } })
      )
    };
    const onActivityChange = vi.fn();
    const onProgress = vi.fn();
    const queue = new QueueService(
      download as unknown as DownloadService,
      history,
      path,
      undefined,
      {
        getSettings: () => live,
        onActivityChange,
        onProgress
      }
    );
    services.push(queue);
    return {
      queue,
      path,
      settings: live,
      history,
      download,
      onProgress,
      onActivityChange,
      add: async (name) => {
        await queue.add({
          metadata: metadata(name),
          exportSettings: DEFAULT_EXPORT_SETTINGS,
          settings
        });
      },
      finish: (id) => pending.get(id)?.(finished),
      fail: (id) =>
        pending.get(id)?.({ ok: false, error: { code: 'PROCESS_FAILED', message: 'Failed' } })
    };
  }

  it('persists the terminal state and updates other renderers when one send throws', async () => {
    const { queue, path, add, finish } = parallelQueue({ removeCompletedItems: false });
    const bad = vi.fn(() => {
      throw Error('renderer closed');
    });
    mockQueueWebContents.push({ isDestroyed: () => false, send: bad });
    const snapshots = recordSnapshots();
    await add('test');
    queue.start(sender);
    const id = queue.getSnapshot().items[0].id;
    finish(id);
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    expect(bad).toHaveBeenCalled();
    expect(snapshots.at(-1)?.items[0].status).toBe('completed');
    expect(JSON.parse(readFileSync(path, 'utf8'))[0]).toMatchObject({ id, status: 'completed' });
  });

  it.each(['complete', 'shutdown'])(
    'round trips five simultaneous jobs on %s using compact JSON',
    async (action) => {
      const {
        queue,
        path,
        add,
        finish,
        settings: live,
        history,
        download
      } = parallelQueue({ simultaneousDownloads: 5, removeCompletedItems: false });
      for (let i = 0; i < 5; i++) await add('five-' + i);
      const snapshots = recordSnapshots();
      queue.start(sender);
      expect(snapshots).toHaveLength(1);
      expect(download.start).toHaveBeenCalledTimes(5);
      const ids = queue.getSnapshot().items.map((item) => item.id);
      if (action === 'complete') {
        for (const id of ids) finish(id);
        await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
        expect(snapshots).toHaveLength(2);
      } else {
        await queue.stopAndWait();
        expect(download.cancel).toHaveBeenCalledTimes(5);
      }
      await queue.dispose();
      const raw = readFileSync(path, 'utf8');
      expect(raw).toBe(JSON.stringify(JSON.parse(raw)) + '\n');
      const restored = new QueueService(
        download as unknown as DownloadService,
        history,
        path,
        undefined,
        { getSettings: () => live }
      );
      services.push(restored);
      const rows = restored.getSnapshot().items;
      expect(rows.map((item) => item.id)).toEqual(ids);
      expect(
        rows.every(
          (item) =>
            item.status === (action === 'shutdown' ? 'paused' : 'completed') && !item.progress
        )
      ).toBe(true);
    }
  );

  it('uses the latest edit when a worker is handed the next pending item', async () => {
    const { queue, download, finish, add } = parallelQueue({ simultaneousDownloads: 1 });
    await add('first');
    await add('second');
    const [first, second] = queue.getSnapshot().items;
    queue.start(sender);
    queue.updateExportSettings({
      itemId: second.id,
      exportSettings: { ...DEFAULT_EXPORT_SETTINGS, outputFormat: 'mp3' }
    });
    finish(first.id);
    await vi.waitFor(() =>
      expect(download.start.mock.calls[1]?.[1].exportSettings.outputFormat).toBe('mp3')
    );
    await queue.stopAndWait();
  });
  it('rechecks cookie consent at dispatch and flushes a paused queue after cancellation', async () => {
    const { queue, download, path } = parallelQueue({ cookiesBrowser: 'none' });
    await queue.add({
      metadata: metadata('revoked'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings: { ...settings, cookiesBrowser: 'firefox' }
    });
    queue.start(sender);
    expect(download.start.mock.calls[0][1].settings.cookiesBrowser).toBe('none');
    await queue.stopAndWait();
    await queue.dispose();
    expect(download.cancel).toHaveBeenCalledOnce();
    expect(queue.hasActiveItem()).toBe(false);
    expect(JSON.parse(readFileSync(path, 'utf8'))[0].status).toBe('paused');
  });
  it.each(['finish', 'fail', 'skip'])(
    'keeps the button busy between transfers after %s and releases it at the end',
    async (outcome) => {
      const { queue, add, finish, fail } = parallelQueue({ simultaneousDownloads: 1 });
      await add('first');
      await add('second');
      const [first, second] = queue.getSnapshot().items;
      queue.start(sender);
      const snapshots = recordSnapshots();
      if (outcome === 'finish') finish(first.id);
      else if (outcome === 'fail') fail(first.id);
      else queue.skipActive(first.id);
      await vi.waitFor(() => expect(queue.getSnapshot().activeItemId).toBe(second.id));
      expect(snapshots.at(-1)?.activeItemId).toBe(second.id);
      expect(snapshots.every((snapshot) => snapshot.activeItemId)).toBe(true);
      fail(second.id);
      await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
      expect(snapshots.at(-1)?.activeItemId).toBeUndefined();
      expect(snapshots.at(-1)?.items.at(-1)?.status).toBe('failed');
    }
  );

  it.each(['pause', 'remove', 'closed'])(
    'reaches a consistent idle state after %s during handoff',
    async (action) => {
      const { queue, add, finish, history } = parallelQueue({ simultaneousDownloads: 1 });
      await add('first');
      await add('second');
      const [first, second] = queue.getSnapshot().items;
      let closed = false;
      queue.start({ isDestroyed: () => closed } as WebContents);
      const snapshots = recordSnapshots();
      vi.mocked(history.update).mockImplementationOnce(async () => {
        if (action === 'pause') queue.pause();
        if (action === 'remove') queue.remove(second.id);
        if (action === 'closed') closed = true;
        return undefined;
      });
      finish(first.id);
      if (action === 'closed') {
        await vi.waitFor(() => expect(queue.getSnapshot().activeItemId).toBe(second.id));
        expect(snapshots.at(-1)?.activeItemId).toBe(second.id);
        finish(second.id);
      }
      await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
      expect(snapshots.at(-1)).toEqual(queue.getSnapshot());
      expect(snapshots.at(-1)?.activeItemId).toBeUndefined();
    }
  );

  it.each(['complete', 'pause', 'cancel', 'shutdown'])(
    'recovers a new recipient during handoff, then handles %s once',
    async (action) => {
      const { queue, add, finish, history, download, onActivityChange, onProgress } = parallelQueue(
        { simultaneousDownloads: 1 }
      );
      let closed = false;
      const initial = { isDestroyed: () => closed, send: vi.fn() };
      const replacement = { isDestroyed: () => false, send: vi.fn() };
      mockQueueWebContents.push(initial);
      await add('first');
      await add('second');
      await add('third');
      const [first, second, third] = queue.getSnapshot().items;
      queue.start(initial as unknown as WebContents);
      vi.mocked(history.update).mockImplementationOnce(async () => {
        closed = true;
        initial.send.mockClear();
        return undefined;
      });
      finish(first.id);
      await vi.waitFor(() => expect(queue.getSnapshot().activeItemId).toBe(second.id));
      mockQueueWebContents.push(replacement);
      const restored = queue.attach(replacement as unknown as WebContents);
      expect(restored.run).toEqual({ position: 2, total: 3 });
      expect(restored.progressById).toEqual({
        [second.id]: expect.objectContaining({ percentage: 10 })
      });
      expect(queue.getSnapshot().progressById).toBeUndefined();
      if (action === 'complete') {
        finish(second.id);
        await vi.waitFor(() => expect(queue.getSnapshot().activeItemId).toBe(third.id));
        expect(download.start.mock.calls[2][0]).toBe(replacement);
        finish(third.id);
      } else if (action === 'pause') queue.pause();
      else if (action === 'cancel') queue.cancelActive();
      else await queue.stopAndWait();
      await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
      expect(initial.send).not.toHaveBeenCalled();
      const terminals = onProgress.mock.calls.filter(([, event]) => event.stage !== 'downloading');
      const expected =
        action === 'complete' ? [first.id, second.id, third.id] : [first.id, second.id];
      expect(terminals.map(([item]) => item.id)).toEqual(expected);
      expect(history.update).toHaveBeenCalledTimes(expected.length);
      expect(onActivityChange.mock.calls.map(([count]) => count)).toEqual([1, 0]);
      const delivered = replacement.send.mock.calls.filter(
        ([channel, event]) => channel === IPC_CHANNELS.queue.progress && event.cleared
      );
      expect(delivered.map(([, event]) => event.itemId)).toEqual(expected.slice(1));
      const latest = replacement.send.mock.calls
        .filter(([channel]) => channel === IPC_CHANNELS.queue.snapshot)
        .at(-1)?.[1];
      expect(latest).toEqual(queue.getSnapshot());
      expect(latest.items.map((item: QueueItem) => item.status)).toEqual(
        action === 'complete' ? [] : action === 'cancel' ? ['pending'] : ['paused', 'pending']
      );
    }
  );

  it('preserves queue positions after pruning and counts additions and removals immediately', async () => {
    const { queue, add, finish } = parallelQueue({ simultaneousDownloads: 1 });
    await add('first');
    await add('second');
    await add('third');
    const [first, second, third] = queue.getSnapshot().items;
    expect(queue.getSnapshot().run).toBeUndefined();
    queue.start(sender);
    expect(queue.getSnapshot().run).toEqual({ position: 1, total: 3 });
    finish(first.id);
    await vi.waitFor(() => expect(queue.getSnapshot().activeItemId).toBe(second.id));
    expect(queue.getSnapshot().items).toHaveLength(2);
    expect(queue.getSnapshot().run).toEqual({ position: 2, total: 3 });
    await add('fourth');
    expect(queue.getSnapshot().run).toEqual({ position: 2, total: 4 });
    queue.remove(third.id);
    expect(queue.getSnapshot().run).toEqual({ position: 2, total: 3 });
    queue.clear();
    expect(queue.getSnapshot().run).toEqual({ position: 2, total: 2 });
    finish(second.id);
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    expect(queue.getSnapshot().run).toBeUndefined();
  });

  it('keeps earlier progress across pause and resume and resets it when the queue is cleared', async () => {
    const { queue, add, finish, path } = parallelQueue({ simultaneousDownloads: 1 });
    await add('one');
    await add('two');
    queue.start(sender);
    finish(queue.getSnapshot().items[0].id);
    await vi.waitFor(() => expect(queue.getSnapshot().run).toEqual({ position: 2, total: 2 }));
    queue.pause();
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([
      expect.objectContaining({ status: 'paused' })
    ]);
    queue.resume(sender);
    expect(queue.getSnapshot().run).toEqual({ position: 2, total: 2 });
    queue.pause();
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    queue.clear();
    await add('new');
    queue.resume(sender);
    expect(queue.getSnapshot().run).toEqual({ position: 1, total: 1 });
    queue.cancelActive();
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
  });

  it('counts each item once after a retry and excludes retained results from the next run', async () => {
    const { queue, add, finish, fail } = parallelQueue({ removeCompletedItems: false });
    await add('first');
    await add('second');
    await add('third');
    const [first, second, third] = queue.getSnapshot().items;
    queue.start(sender);
    expect(queue.getSnapshot().run).toEqual({ position: 2, total: 3 });
    fail(first.id);
    await vi.waitFor(() => expect(queue.getSnapshot().run).toEqual({ position: 3, total: 3 }));
    await queue.retry(first.id);
    expect(queue.getSnapshot().run).toEqual({ position: 3, total: 3 });
    finish(second.id);
    await vi.waitFor(() => expect(queue.getSnapshot().activeItemId).toBe(first.id));
    expect(queue.getSnapshot().run).toEqual({ position: 3, total: 3 });
    finish(first.id);
    fail(third.id);
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    expect(queue.getSnapshot().items.map((item) => item.status)).toEqual([
      'completed',
      'completed',
      'failed'
    ]);
    await add('new');
    queue.start(sender);
    expect(queue.getSnapshot().run).toEqual({ position: 1, total: 1 });
    queue.cancelActive();
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
  });

  it('does not cancel a replacement transfer when the confirmed set of active items has changed', async () => {
    const { queue, add, finish, download } = parallelQueue();
    await add('one');
    await add('two');
    await add('three');
    const [one, two, three] = queue.getSnapshot().items;
    queue.start(sender);
    finish(one.id);
    await vi.waitFor(() => expect(download.start).toHaveBeenCalledTimes(3));
    const before = queue.getSnapshot();
    expect(queue.cancelActive([one.id, two.id])).toEqual({ ok: true, data: before });
    expect(queue.cancelActive([two.id])).toEqual({ ok: true, data: before });
    expect(download.cancel).not.toHaveBeenCalled();
    expect(queue.getSnapshot().paused).toBe(false);
    queue.cancelActive([three.id, two.id]);
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    expect(download.cancel.mock.calls.flat()).toEqual([two.id, three.id]);
    expect(queue.getSnapshot().paused).toBe(true);
  });

  it('runs up to the cap, skips only the requested item and immediately fills its slot', async () => {
    const { queue, add, download, finish, onActivityChange, onProgress } = parallelQueue();
    await add('one');
    await add('two');
    await add('three');
    const [one, two, three] = queue.getSnapshot().items;
    queue.start(sender);
    expect(queue.getSnapshot().items.map((item) => item.status)).toEqual([
      'active',
      'active',
      'pending'
    ]);
    expect(queue.getSnapshot().activeItemId).toBe(one.id);
    expect(download.start).toHaveBeenCalledTimes(2);
    queue.skipActive(two.id);
    await vi.waitFor(() => expect(download.start).toHaveBeenCalledTimes(3));
    expect(download.cancel).toHaveBeenCalledExactlyOnceWith(two.id);
    expect(queue.getSnapshot().items.map((item) => item.id)).toEqual([one.id, three.id]);
    expect(queue.getSnapshot().run).toEqual({ position: 3, total: 3 });
    finish(three.id);
    finish(one.id);
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    expect(queue.getSnapshot().items).toEqual([]);
    expect(onActivityChange.mock.calls.flat()).toEqual([1, 2, 1, 0]);
    expect(onProgress.mock.calls.map(([, progress]) => progress.stage)).toEqual([
      'downloading',
      'downloading',
      'cancelled',
      'downloading',
      'completed',
      'completed'
    ]);
  });

  it('applies changed limits to upcoming transfers while leaving active jobs alone', async () => {
    const {
      queue,
      settings: live,
      download,
      finish,
      add
    } = parallelQueue({ simultaneousDownloads: 1 });
    await add('one');
    await add('two');
    const [one, two] = queue.getSnapshot().items;
    queue.start(sender);
    expect(download.start).toHaveBeenCalledTimes(1);
    Object.assign(live, {
      simultaneousDownloads: 2,
      speedLimitMbps: 2.5,
      retryFailedDownloads: 0,
      gpuVideoEncoding: 'cpu'
    });
    queue.applySettings();
    expect(download.start.mock.calls[1][1].settings).toMatchObject({
      speedLimitMbps: 2.5,
      retryFailedDownloads: 0,
      gpuVideoEncoding: 'cpu'
    });
    live.simultaneousDownloads = 1;
    queue.applySettings();
    await add('three');
    const three = queue.getSnapshot().items[2];
    finish(two.id);
    await vi.waitFor(() => expect(queue.getSnapshot().items).toHaveLength(2));
    expect(download.start).toHaveBeenCalledTimes(2);
    expect(download.cancel).not.toHaveBeenCalled();
    finish(one.id);
    await vi.waitFor(() => expect(download.start).toHaveBeenCalledTimes(3));
    finish(three.id);
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
  });

  it('keeps completed items and paths across a restart until automatic removal is enabled', async () => {
    const {
      queue,
      settings: live,
      download,
      finish,
      add,
      path,
      history
    } = parallelQueue({
      removeCompletedItems: false,
      newItemsPosition: 'top'
    });
    await add('first');
    await add('second');
    expect(queue.getSnapshot().items.map((item) => item.metadata.title)).toEqual([
      'second',
      'first'
    ]);
    queue.start(sender);
    await add('third');
    await add('fourth');
    const order = queue.getSnapshot().items;
    expect(order.map((item) => item.metadata.title)).toEqual([
      'second',
      'first',
      'fourth',
      'third'
    ]);
    finish(order[0].id);
    finish(order[1].id);
    await vi.waitFor(() => expect(download.start).toHaveBeenCalledTimes(4));
    finish(order[2].id);
    finish(order[3].id);
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    const restored = new QueueService(
      download as unknown as DownloadService,
      history,
      path,
      undefined,
      { getSettings: () => live }
    );
    services.push(restored);
    const items = restored.getSnapshot().items;
    expect(items).toHaveLength(4);
    expect(
      items.every((item) => item.status === 'completed' && item.outputPath === 'saved.mp4')
    ).toBe(true);
    live.removeCompletedItems = true;
    restored.applySettings();
    expect(restored.getSnapshot().items).toEqual([]);
  });

  it('pauses all transfers and resumes them without losing pending items', async () => {
    const { queue, add, download } = parallelQueue();
    await add('one');
    await add('two');
    await add('three');
    queue.start(sender);
    expect(queue.getSnapshot().run).toEqual({ position: 2, total: 3 });
    queue.pause();
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    expect(queue.getSnapshot().run).toBeUndefined();
    expect(queue.getSnapshot().items.map((item) => item.status)).toEqual([
      'paused',
      'paused',
      'pending'
    ]);
    queue.resume(sender);
    expect(download.start).toHaveBeenCalledTimes(4);
    expect(queue.getSnapshot().run).toEqual({ position: 2, total: 3 });
    queue.cancelActive();
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
    expect(queue.getSnapshot().items.map((item) => item.status)).toEqual(['pending']);
    queue.resume(sender);
    expect(queue.getSnapshot().run).toEqual({ position: 1, total: 1 });
    queue.cancelActive();
    await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
  });
});

describe('QueueService export settings updates', () => {
  it('merges missing video bitrate and trim settings into persisted queue items', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const filePath = join(directory, 'queue.json');
    writeFileSync(
      filePath,
      JSON.stringify([
        {
          id: 'legacy',
          metadata: metadata('legacy'),
          exportSettings: {
            outputFormat: 'mp4',
            resolution: 'auto',
            audioBitrate: 'auto',
            frameRate: 'auto',
            videoCodec: 'auto',
            audioCodec: 'auto'
          },
          settings,
          status: 'pending',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ]),
      'utf8'
    );

    const service = new QueueService({} as DownloadService, {} as HistoryService, filePath);
    services.push(service);

    expect(service.getSnapshot().items[0].exportSettings.videoBitrate).toBe('auto');
    expect(service.getSnapshot().items[0].exportSettings.trimStartSeconds).toBe(0);
    expect(service.getSnapshot().items[0].exportSettings.trimEndSeconds).toBeUndefined();
  });

  it('prunes completed and cancelled persisted queue items', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const filePath = join(directory, 'queue.json');
    writeFileSync(
      filePath,
      JSON.stringify([
        queueItem('pending', 'pending'),
        queueItem('completed', 'completed'),
        queueItem('cancelled', 'cancelled')
      ]),
      'utf8'
    );

    const service = new QueueService({} as DownloadService, {} as HistoryService, filePath);
    services.push(service);

    expect(service.getSnapshot().items.map((item) => item.id)).toEqual(['pending']);
  });

  it('updates export settings for pending queue items', async () => {
    const service = createQueueService();
    const addResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!addResult.ok) throw new Error(addResult.error.message);
    const itemId = addResult.data.items[0].id;
    const nextSettings: ExportSettings = { ...DEFAULT_EXPORT_SETTINGS, outputFormat: 'mkv' };

    const result = service.updateExportSettings({ itemId, exportSettings: nextSettings });

    expect(result.ok).toBe(true);
    expect(service.getSnapshot().items[0].exportSettings).toEqual(nextSettings);
  });

  it('does not persist or broadcast full snapshots on live progress updates', async () => {
    let emitProgress: ((progress: DownloadProgress) => void) | undefined;
    let resolveDownload: ((value: { ok: true; data: DownloadProgress }) => void) | undefined;
    const downloadService = {
      start: vi.fn().mockImplementation(
        async (
          _sender,
          _request,
          options?: { onProgress?: (progress: DownloadProgress) => void }
        ) =>
          new Promise((resolve) => {
            emitProgress = options?.onProgress;
            resolveDownload = resolve;
          })
      ),
      cancel: vi.fn()
    } as unknown as DownloadService;
    const historyService = {
      addStarted: vi.fn((item: QueueItem) => ({
        id: `${item.id}-history`,
        queueItemId: item.id,
        metadata: item.metadata,
        exportSettings: item.exportSettings,
        settings: item.settings,
        status: 'started',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })),
      update: vi.fn()
    } as unknown as HistoryService;
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const filePath = join(directory, 'queue.json');
    const broadcastTarget = { isDestroyed: () => false, send: vi.fn() };
    mockQueueWebContents.push(broadcastTarget);
    const service = new QueueService(downloadService, historyService, filePath);
    services.push(service);
    const addResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!addResult.ok) throw new Error(addResult.error.message);

    service.start({ isDestroyed: () => false } as WebContents);

    await vi.waitFor(() => {
      expect(service.getSnapshot().activeItemId).toBe(addResult.data.items[0].id);
    });
    await service.dispose();
    const queueFileBeforeProgress = readFileSync(filePath, 'utf8');
    broadcastTarget.send.mockClear();

    emitProgress?.({
      stage: 'downloading',
      stageLabel: 'Downloading',
      percentage: 42,
      logPath: '/logs/one.log'
    });

    await service.dispose();
    const queueFileAfterProgress = readFileSync(filePath, 'utf8');

    expect(queueFileAfterProgress).toBe(queueFileBeforeProgress);
    expect(
      broadcastTarget.send.mock.calls.some(([channel]) => channel === IPC_CHANNELS.queue.snapshot)
    ).toBe(false);
    expect(
      broadcastTarget.send.mock.calls.some(([channel, event]) => {
        return (
          channel === IPC_CHANNELS.queue.progress &&
          event.itemId === addResult.data.items[0].id &&
          event.progress?.percentage === 42 &&
          event.cleared === false
        );
      })
    ).toBe(true);

    resolveDownload?.({
      ok: true,
      data: {
        stage: 'completed',
        stageLabel: 'Completed',
        percentage: 100,
        outputPath: '/downloads/video.mp4',
        logPath: '/logs/video.log'
      }
    });
  });

  it('does not prompt when a queue item is added without a save path', async () => {
    vi.mocked(dialog.showSaveDialog).mockClear();
    const service = createQueueService();

    const addResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });

    if (!addResult.ok) throw new Error(addResult.error.message);
    expect(addResult.data.items[0].requestedOutputPath).toBeUndefined();
    expect(vi.mocked(dialog.showSaveDialog)).not.toHaveBeenCalled();
  });

  it('reuses fetched history entries for matching preview request ids', async () => {
    const historyService = {
      findReusableFetchedByRequestId: vi.fn().mockReturnValue({ id: 'history-entry' })
    } as unknown as HistoryService;
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const service = new QueueService(
      {} as DownloadService,
      historyService,
      join(directory, 'queue.json')
    );
    services.push(service);

    const addResult = await service.add({
      metadata: metadata('matching-request'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!addResult.ok) throw new Error(addResult.error.message);

    expect(addResult.data.items[0]?.historyEntryId).toBe('history-entry');
    expect(historyService.findReusableFetchedByRequestId).toHaveBeenCalledWith('matching-request');
  });

  it('rejects export settings updates for active queue items', async () => {
    let resolveDownload: ((value: { ok: true; data: DownloadProgress }) => void) | undefined;
    const downloadService = {
      start: vi.fn().mockImplementation(
        async () =>
          new Promise((resolve) => {
            resolveDownload = resolve;
          })
      ),
      cancel: vi.fn()
    } as unknown as DownloadService;
    const historyService = {
      addStarted: vi.fn((item: QueueItem) => ({
        id: `${item.id}-history`,
        queueItemId: item.id,
        metadata: item.metadata,
        exportSettings: item.exportSettings,
        settings: item.settings,
        status: 'started',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })),
      update: vi.fn()
    } as unknown as HistoryService;
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const service = new QueueService(
      downloadService,
      historyService,
      join(directory, 'queue.json')
    );
    services.push(service);
    const addResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!addResult.ok) throw new Error(addResult.error.message);
    const itemId = addResult.data.items[0].id;
    service.start({ isDestroyed: () => false } as WebContents);

    await vi.waitFor(() => {
      expect(service.getSnapshot().activeItemId).toBe(itemId);
    });

    const result = service.updateExportSettings({
      itemId,
      exportSettings: { ...DEFAULT_EXPORT_SETTINGS, outputFormat: 'webm' }
    });

    expect(result.ok).toBe(false);

    resolveDownload?.({
      ok: true,
      data: {
        stage: 'completed',
        stageLabel: 'Completed',
        percentage: 100,
        outputPath: '/downloads/video.mp4',
        logPath: '/logs/video.log'
      }
    });
  });

  it('prunes completed queue items after history is updated', async () => {
    const completedProgress: DownloadProgress = {
      stage: 'completed',
      stageLabel: 'Completed',
      percentage: 100,
      outputPath: '/downloads/video.mp4',
      logPath: '/logs/video.log'
    };
    const downloadService = {
      start: vi.fn().mockResolvedValue({ ok: true, data: completedProgress }),
      cancel: vi.fn()
    } as unknown as DownloadService;
    const historyService = {
      addStarted: vi.fn((item: QueueItem) => ({
        id: 'history-entry',
        queueItemId: item.id,
        metadata: item.metadata,
        exportSettings: item.exportSettings,
        settings: item.settings,
        status: 'started',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })),
      update: vi.fn()
    } as unknown as HistoryService;
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const service = new QueueService(
      downloadService,
      historyService,
      join(directory, 'queue.json')
    );
    services.push(service);
    const addResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!addResult.ok) throw new Error(addResult.error.message);

    service.start({ isDestroyed: () => false } as WebContents);

    await vi.waitFor(() => {
      expect(service.getSnapshot().items).toEqual([]);
    });
    expect(historyService.update).toHaveBeenCalledWith('history-entry', 'completed', {
      outputPath: '/downloads/video.mp4',
      logPath: '/logs/video.log'
    });
  });

  it('emits cleared queue progress when a download fails', async () => {
    let emitProgress: ((progress: DownloadProgress) => void) | undefined;
    let resolveDownload:
      | ((value: {
          ok: false;
          error: { code: 'PROCESS_FAILED'; message: string; details: string };
        }) => void)
      | undefined;
    const downloadService = {
      start: vi.fn().mockImplementation(
        async (
          _sender,
          _request,
          options?: { onProgress?: (progress: DownloadProgress) => void }
        ) =>
          new Promise((resolve) => {
            emitProgress = options?.onProgress;
            resolveDownload = resolve;
          })
      ),
      cancel: vi.fn()
    } as unknown as DownloadService;
    const historyService = {
      addStarted: vi.fn((item: QueueItem) => ({
        id: `${item.id}-history`,
        queueItemId: item.id,
        metadata: item.metadata,
        exportSettings: item.exportSettings,
        settings: item.settings,
        status: 'started',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })),
      update: vi.fn()
    } as unknown as HistoryService;
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const broadcastTarget = { isDestroyed: () => false, send: vi.fn() };
    mockQueueWebContents.push(broadcastTarget);
    const service = new QueueService(
      downloadService,
      historyService,
      join(directory, 'queue.json')
    );
    services.push(service);
    const addResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!addResult.ok) throw new Error(addResult.error.message);

    service.start({ isDestroyed: () => false } as WebContents);
    await vi.waitFor(() => {
      expect(service.getSnapshot().activeItemId).toBe(addResult.data.items[0].id);
    });

    emitProgress?.({
      stage: 'downloading',
      stageLabel: 'Downloading',
      percentage: 12,
      logPath: '/logs/one.log'
    });
    broadcastTarget.send.mockClear();

    resolveDownload?.({
      ok: false,
      error: {
        code: 'PROCESS_FAILED',
        message: 'ffmpeg failed',
        details: '/logs/one.log'
      }
    });

    await vi.waitFor(() => {
      expect(service.getSnapshot().items[0]?.status).toBe('failed');
    });

    expect(service.getSnapshot().items[0]?.progress).toBeUndefined();
    expect(broadcastTarget.send.mock.calls[0]).toMatchObject([
      IPC_CHANNELS.queue.snapshot,
      { items: [{ status: 'failed' }] }
    ]);
    expect(
      broadcastTarget.send.mock.calls.some(([channel, event]) => {
        return (
          channel === IPC_CHANNELS.queue.progress &&
          event.itemId === addResult.data.items[0].id &&
          event.cleared === true &&
          event.logPath === '/logs/one.log'
        );
      })
    ).toBe(true);
  });

  it('emits cleared queue progress when a download is paused', async () => {
    let emitProgress: ((progress: DownloadProgress) => void) | undefined;
    let resolveDownload:
      | ((value: {
          ok: false;
          error: { code: 'CANCELLED'; message: string; details: string };
        }) => void)
      | undefined;
    const downloadService = {
      start: vi.fn().mockImplementation(
        async (
          _sender,
          _request,
          options?: { onProgress?: (progress: DownloadProgress) => void }
        ) =>
          new Promise((resolve) => {
            emitProgress = options?.onProgress;
            resolveDownload = resolve;
          })
      ),
      cancel: vi.fn()
    } as unknown as DownloadService;
    const historyService = {
      addStarted: vi.fn((item: QueueItem) => ({
        id: `${item.id}-history`,
        queueItemId: item.id,
        metadata: item.metadata,
        exportSettings: item.exportSettings,
        settings: item.settings,
        status: 'started',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })),
      update: vi.fn()
    } as unknown as HistoryService;
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const broadcastTarget = { isDestroyed: () => false, send: vi.fn() };
    mockQueueWebContents.push(broadcastTarget);
    const service = new QueueService(
      downloadService,
      historyService,
      join(directory, 'queue.json')
    );
    services.push(service);
    const addResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!addResult.ok) throw new Error(addResult.error.message);

    service.start({ isDestroyed: () => false } as WebContents);
    await vi.waitFor(() => {
      expect(service.getSnapshot().activeItemId).toBe(addResult.data.items[0].id);
    });

    emitProgress?.({
      stage: 'downloading',
      stageLabel: 'Downloading',
      percentage: 55,
      logPath: '/logs/one.log'
    });
    service.pause();
    broadcastTarget.send.mockClear();

    resolveDownload?.({
      ok: false,
      error: {
        code: 'CANCELLED',
        message: 'Cancelled by user.',
        details: '/logs/one.log'
      }
    });

    await vi.waitFor(() => {
      expect(service.getSnapshot().items[0]?.status).toBe('paused');
    });

    expect(service.getSnapshot().items[0]?.progress).toBeUndefined();
    expect(
      broadcastTarget.send.mock.calls.some(([channel, event]) => {
        return (
          channel === IPC_CHANNELS.queue.progress &&
          event.itemId === addResult.data.items[0].id &&
          event.cleared === true &&
          event.logPath === '/logs/one.log'
        );
      })
    ).toBe(true);
  });

  it('skips the active item, preserves cancelled history, and continues to the next item', async () => {
    const completedProgress: DownloadProgress = {
      stage: 'completed',
      stageLabel: 'Completed',
      percentage: 100,
      outputPath: '/downloads/two.mp4',
      logPath: '/logs/two.log'
    };
    let resolveFirstDownload:
      | ((value: {
          ok: false;
          error: { code: 'CANCELLED'; message: string; details: string };
        }) => void)
      | undefined;
    const downloadService = {
      start: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirstDownload = resolve;
            })
        )
        .mockResolvedValueOnce({ ok: true, data: completedProgress }),
      cancel: vi.fn()
    } as unknown as DownloadService;
    const historyService = {
      addStarted: vi.fn((item: QueueItem) => ({
        id: `${item.id}-history`,
        queueItemId: item.id,
        metadata: item.metadata,
        exportSettings: item.exportSettings,
        settings: item.settings,
        status: 'started',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })),
      update: vi.fn()
    } as unknown as HistoryService;
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const service = new QueueService(
      downloadService,
      historyService,
      join(directory, 'queue.json')
    );
    services.push(service);
    const firstAddResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!firstAddResult.ok) throw new Error(firstAddResult.error.message);
    const secondAddResult = await service.add({
      metadata: metadata('two'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!secondAddResult.ok) throw new Error(secondAddResult.error.message);
    const firstItemId = firstAddResult.data.items[0].id;
    const secondItemId = secondAddResult.data.items[1].id;

    service.start({ isDestroyed: () => false } as WebContents);

    await vi.waitFor(() => {
      expect(service.getSnapshot().activeItemId).toBe(firstItemId);
    });

    const skipResult = service.skipActive();
    expect(skipResult.ok).toBe(true);
    expect(downloadService.cancel).toHaveBeenCalledTimes(1);

    resolveFirstDownload?.({
      ok: false,
      error: {
        code: 'CANCELLED',
        message: 'Cancelled by user.',
        details: '/logs/one.log'
      }
    });

    await vi.waitFor(() => {
      expect(downloadService.start).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(service.getSnapshot().items).toEqual([]);
    });
    expect(historyService.update).toHaveBeenCalledWith(`${firstItemId}-history`, 'cancelled', {
      error: 'Cancelled.',
      logPath: '/logs/one.log'
    });
    expect(historyService.update).toHaveBeenCalledWith(`${secondItemId}-history`, 'completed', {
      outputPath: '/downloads/two.mp4',
      logPath: '/logs/two.log'
    });
  });

  it('skips the only active item and leaves the queue empty', async () => {
    let resolveDownload:
      | ((value: {
          ok: false;
          error: { code: 'CANCELLED'; message: string; details: string };
        }) => void)
      | undefined;
    const downloadService = {
      start: vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveDownload = resolve;
          })
      ),
      cancel: vi.fn()
    } as unknown as DownloadService;
    const historyService = {
      addStarted: vi.fn((item: QueueItem) => ({
        id: `${item.id}-history`,
        queueItemId: item.id,
        metadata: item.metadata,
        exportSettings: item.exportSettings,
        settings: item.settings,
        status: 'started',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })),
      update: vi.fn()
    } as unknown as HistoryService;
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const service = new QueueService(
      downloadService,
      historyService,
      join(directory, 'queue.json')
    );
    services.push(service);
    const addResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!addResult.ok) throw new Error(addResult.error.message);
    const itemId = addResult.data.items[0].id;

    service.start({ isDestroyed: () => false } as WebContents);

    await vi.waitFor(() => {
      expect(service.getSnapshot().activeItemId).toBe(itemId);
    });

    service.skipActive();
    expect(downloadService.cancel).toHaveBeenCalledTimes(1);

    resolveDownload?.({
      ok: false,
      error: {
        code: 'CANCELLED',
        message: 'Cancelled by user.',
        details: '/logs/one.log'
      }
    });

    await vi.waitFor(() => {
      expect(service.getSnapshot().items).toEqual([]);
    });
    expect(service.getSnapshot().paused).toBe(false);
    expect(historyService.update).toHaveBeenCalledWith(`${itemId}-history`, 'cancelled', {
      error: 'Cancelled.',
      logPath: '/logs/one.log'
    });
  });

  it('keeps remaining items pending when cancelActive is used', async () => {
    let resolveFirstDownload:
      | ((value: {
          ok: false;
          error: { code: 'CANCELLED'; message: string; details: string };
        }) => void)
      | undefined;
    const downloadService = {
      start: vi.fn().mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstDownload = resolve;
          })
      ),
      cancel: vi.fn()
    } as unknown as DownloadService;
    const historyService = {
      addStarted: vi.fn((item: QueueItem) => ({
        id: `${item.id}-history`,
        queueItemId: item.id,
        metadata: item.metadata,
        exportSettings: item.exportSettings,
        settings: item.settings,
        status: 'started',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })),
      update: vi.fn()
    } as unknown as HistoryService;
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-queue-'));
    tempDirs.push(directory);
    const service = new QueueService(
      downloadService,
      historyService,
      join(directory, 'queue.json')
    );
    services.push(service);
    const firstAddResult = await service.add({
      metadata: metadata('one'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!firstAddResult.ok) throw new Error(firstAddResult.error.message);
    const secondAddResult = await service.add({
      metadata: metadata('two'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings
    });
    if (!secondAddResult.ok) throw new Error(secondAddResult.error.message);
    const firstItemId = firstAddResult.data.items[0].id;
    const secondItemId = secondAddResult.data.items[1].id;

    service.start({ isDestroyed: () => false } as WebContents);

    await vi.waitFor(() => {
      expect(service.getSnapshot().activeItemId).toBe(firstItemId);
    });

    const cancelResult = service.cancelActive();
    expect(cancelResult.ok).toBe(true);
    expect(downloadService.cancel).toHaveBeenCalledTimes(1);

    resolveFirstDownload?.({
      ok: false,
      error: {
        code: 'CANCELLED',
        message: 'Cancelled by user.',
        details: '/logs/one.log'
      }
    });

    await vi.waitFor(() => {
      expect(service.getSnapshot().items.map((item) => item.id)).toEqual([secondItemId]);
    });
    expect(service.getSnapshot().items[0].status).toBe('pending');
    expect(service.getSnapshot().paused).toBe(true);
    expect(downloadService.start).toHaveBeenCalledTimes(1);
    expect(historyService.update).toHaveBeenCalledWith(`${firstItemId}-history`, 'cancelled', {
      error: 'Cancelled.',
      logPath: '/logs/one.log'
    });
  });
});
