import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type {
  AppSettings,
  DownloadProgress,
  IpcResult,
  QueueItem,
  QueueProgressEvent,
  QueueSnapshot,
  VideoMetadata
} from '@shared/types';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useUiStore } from '@renderer/stores/uiStore';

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

function ok<T>(data: T): IpcResult<T> {
  return { ok: true, data };
}

function metadata(id: string): VideoMetadata {
  return {
    requestId: id,
    url: `https://example.com/${id}`,
    title: id,
    containers: [],
    videoCodecs: [],
    audioCodecs: [],
    fpsOptions: [],
    formats: []
  };
}

function queueItem(id: string, status: QueueItem['status']): QueueItem {
  return {
    id,
    metadata: metadata(id),
    exportSettings: DEFAULT_EXPORT_SETTINGS,
    settings,
    status,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
}

function installQueueMock(initialSnapshot: QueueSnapshot): {
  emitSnapshot: (snapshot: QueueSnapshot) => void;
  emitProgress: (event: QueueProgressEvent) => void;
} {
  let snapshotListener: ((snapshot: QueueSnapshot) => void) | null = null;
  let progressListener: ((event: QueueProgressEvent) => void) | null = null;

  vi.stubGlobal('window', {
    cosmo: {
      queue: {
        get: vi.fn(async () => ok(initialSnapshot)),
        add: vi.fn(),
        addPlaylist: vi.fn(),
        start: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        cancelActive: vi.fn(),
        skipActive: vi.fn(),
        remove: vi.fn(),
        removeMany: vi.fn(),
        reorder: vi.fn(),
        move: vi.fn(),
        moveMany: vi.fn(),
        updateExportSettings: vi.fn(),
        retry: vi.fn(),
        clear: vi.fn(),
        onSnapshot: vi.fn((listener: (snapshot: QueueSnapshot) => void) => {
          snapshotListener = listener;
          return () => {
            snapshotListener = null;
          };
        }),
        onProgress: vi.fn((listener: (event: QueueProgressEvent) => void) => {
          progressListener = listener;
          return () => {
            progressListener = null;
          };
        })
      }
    }
  });

  return {
    emitSnapshot: (snapshot) => snapshotListener?.(snapshot),
    emitProgress: (event) => progressListener?.(event)
  };
}

beforeEach(() => {
  vi.unstubAllGlobals();
  useQueueStore.setState({
    items: [],
    activeItemId: undefined,
    run: undefined,
    paused: true,
    progressById: {},
    isSubscribed: false,
    error: undefined
  });
  useUiStore.setState({
    activeContent: 'exportSettings',
    activeExportTarget: null,
    previewExportSettings: DEFAULT_EXPORT_SETTINGS,
    lastEditableExportSettings: DEFAULT_EXPORT_SETTINGS
  });
});

describe('useQueueStore keyboard reordering', () => {
  it('reports cancellation on rejection and success only for an applied move', async () => {
    const items = [queueItem('a', 'pending'), queueItem('b', 'pending')];
    installQueueMock({ items, paused: true });
    const store = useQueueStore.getState();
    await store.load();
    vi.mocked(window.cosmo.queue.moveMany)
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'VALIDATION_ERROR', message: 'Unavailable' }
      })
      .mockResolvedValueOnce(ok({ items: [items[1], items[0]], paused: true }));
    expect(await store.moveMany(['a'], 1)).toBe(false);
    expect(useQueueStore.getState().items).toEqual(items);
    expect(await store.moveMany(['a'], 1)).toBe(true);
    expect(useQueueStore.getState().items).toEqual([items[1], items[0]]);
  });
});

describe('useQueueStore duplicate handling', () => {
  it('leaves the queue untouched and returns no item after skipping a duplicate', async () => {
    const existing = queueItem('existing', 'pending');
    installQueueMock({ items: [existing], paused: true });
    await useQueueStore.getState().load();
    useQueueStore.setState({ error: 'old error' });
    vi.mocked(window.cosmo.queue.add).mockResolvedValueOnce({
      ok: false,
      error: { code: 'CANCELLED', message: 'Duplicate queue item skipped.' }
    });
    const added = await useQueueStore
      .getState()
      .add(existing.metadata, DEFAULT_EXPORT_SETTINGS, settings);
    expect(added).toBeNull();
    expect(useQueueStore.getState().items).toEqual([existing]);
    expect(useQueueStore.getState().error).toBeUndefined();
  });
});

describe('useQueueStore export edits', () => {
  it('keeps the last accepted settings after a newer save and reload both fail', async () => {
    const one = queueItem('first', 'pending');
    const two = queueItem('second', 'pending');
    installQueueMock({ items: [one, two], paused: true });
    const store = useQueueStore.getState();
    await store.load();
    useUiStore.getState().setActiveExportTarget({ type: 'queue', itemId: one.id });
    const accepted = { ...one.exportSettings, outputFormat: 'mp3' as const };
    const response = Promise.withResolvers<IpcResult<typeof one.exportSettings>>();
    vi.mocked(window.cosmo.queue.updateExportSettings)
      .mockReturnValueOnce(response.promise)
      .mockRejectedValueOnce(new Error('Offline'));
    vi.mocked(window.cosmo.queue.get).mockRejectedValueOnce(new Error('Offline'));
    const first = store.updateExportSettings(one.id, accepted);
    const second = store.updateExportSettings(one.id, {
      ...one.exportSettings,
      outputFormat: 'webm'
    });
    expect(useQueueStore.getState().items[0].exportSettings.outputFormat).toBe('webm');
    const starting = store.start();
    useUiStore.getState().setActiveExportTarget({ type: 'queue', itemId: two.id });
    await Promise.resolve();
    response.resolve(ok(accepted));
    await Promise.all([first, second, starting]);
    expect(window.cosmo.queue.start).not.toHaveBeenCalled();
    expect(useQueueStore.getState().items[0].exportSettings).toEqual(accepted);
    expect(useQueueStore.getState().items[1]).toEqual(two);
    expect(useUiStore.getState().activeExportTarget).toEqual({ type: 'queue', itemId: two.id });
    expect(useQueueStore.getState().error).toBeDefined();
  });

  it('does not reinsert a removed item on a delayed edit reply', async () => {
    const row = queueItem('pending', 'pending');
    installQueueMock({ items: [row], paused: true });
    const store = useQueueStore.getState();
    await store.load();
    const response = Promise.withResolvers<IpcResult<typeof row.exportSettings>>();
    vi.mocked(window.cosmo.queue.updateExportSettings).mockReturnValueOnce(response.promise);
    const edit = store.updateExportSettings(row.id, row.exportSettings);
    vi.mocked(window.cosmo.queue.remove).mockResolvedValueOnce(ok({ items: [], paused: true }));
    await store.remove(row.id);
    response.resolve(ok(row.exportSettings));
    await edit;
    expect(useQueueStore.getState().items).toEqual([]);
    expect(await store.flushExportSettingsSaves()).toBe(true);
  });

  it('blocks starts and retries waiting on a rejected edit, including during rollback', async () => {
    const item = queueItem('edited', 'pending');
    const snapshot = { items: [item], paused: true };
    installQueueMock(snapshot);
    const store = useQueueStore.getState();
    await store.load();
    const rollback = Promise.withResolvers<IpcResult<QueueSnapshot>>();
    const reading = Promise.withResolvers<void>();
    vi.mocked(window.cosmo.queue.get).mockImplementationOnce(() => {
      reading.resolve();
      return rollback.promise;
    });
    vi.mocked(window.cosmo.queue.updateExportSettings).mockResolvedValueOnce({
      ok: false,
      error: { code: 'VALIDATION_ERROR', message: 'Edit rejected.' }
    });
    vi.mocked(window.cosmo.queue.start).mockResolvedValue(ok(snapshot));
    vi.mocked(window.cosmo.queue.resume).mockResolvedValue(ok(snapshot));
    vi.mocked(window.cosmo.queue.retry).mockResolvedValue(ok(snapshot));
    const edit = store.updateExportSettings(item.id, {
      ...item.exportSettings,
      outputFormat: 'mp3'
    });
    const start = store.start();
    await reading.promise;
    const resume = store.resume();
    const retry = store.retry(item.id);
    expect(useQueueStore.getState().items[0].exportSettings.outputFormat).toBe('mp3');
    rollback.resolve(ok(snapshot));
    await Promise.all([edit, start, resume]);
    expect(await retry).toBe(false);
    expect(window.cosmo.queue.start).not.toHaveBeenCalled();
    expect(window.cosmo.queue.resume).not.toHaveBeenCalled();
    expect(window.cosmo.queue.retry).not.toHaveBeenCalled();
    expect(useQueueStore.getState().items[0].exportSettings.outputFormat).toBe('mp4');
    expect(useQueueStore.getState().error).toBe('Edit rejected.');

    // A new action after rollback sees the restored settings.
    await store.start();
    expect(window.cosmo.queue.start).toHaveBeenCalledOnce();
  });

  it('does not let an old rollback undo a newer acknowledged save', async () => {
    const item = queueItem('edited', 'pending');
    const snapshot = { items: [item], paused: true };
    installQueueMock(snapshot);
    const store = useQueueStore.getState();
    await store.load();
    const rollback = Promise.withResolvers<IpcResult<QueueSnapshot>>();
    const reading = Promise.withResolvers<void>();
    vi.mocked(window.cosmo.queue.get).mockImplementationOnce(() => {
      reading.resolve();
      return rollback.promise;
    });
    const latest = { ...item.exportSettings, outputFormat: 'webm' as const };
    vi.mocked(window.cosmo.queue.updateExportSettings)
      .mockRejectedValueOnce(new Error('Save failed.'))
      .mockResolvedValueOnce(ok(latest));
    const edit = store.updateExportSettings(item.id, {
      ...item.exportSettings,
      outputFormat: 'mp3'
    });
    await reading.promise;
    await store.updateExportSettings(item.id, latest);
    rollback.resolve(ok(snapshot));
    await edit;
    expect(useQueueStore.getState().items[0].exportSettings).toEqual(latest);
    expect(useQueueStore.getState().error).toBeUndefined();
  });

  it('restores the previous settings if the save and reload both fail', async () => {
    const item = queueItem('edited', 'pending');
    installQueueMock({ items: [item], paused: true });
    const store = useQueueStore.getState();
    await store.load();
    vi.mocked(window.cosmo.queue.get).mockRejectedValueOnce(new Error('Disconnected.'));
    vi.mocked(window.cosmo.queue.updateExportSettings).mockRejectedValueOnce(
      new Error('Disconnected.')
    );
    const edit = store.updateExportSettings(item.id, {
      ...item.exportSettings,
      outputFormat: 'mp3'
    });
    expect(await store.flushExportSettingsSaves()).toBe(false);
    await edit;
    expect(useQueueStore.getState().items[0].exportSettings).toEqual(item.exportSettings);
    expect(useQueueStore.getState().error).toBeDefined();
  });
});

describe('useQueueStore playlist additions', () => {
  it('applies the batch once and returns the counts without starting the queue', async () => {
    const song = queueItem('member', 'pending');
    const request = {
      metadata: {
        ...metadata('playlist'),
        playlist: { entries: [{ id: '1', title: 'Song', url: song.metadata.url }] }
      },
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      settings,
      indices: [0],
      includeDuplicates: false
    };
    installQueueMock({ items: [], paused: true });
    vi.mocked(window.cosmo.queue.addPlaylist).mockResolvedValue(
      ok({ added: 1, skipped: 0, snapshot: { items: [song], paused: true } })
    );
    expect(await useQueueStore.getState().addPlaylist(request)).toEqual({ added: 1, skipped: 0 });
    expect(window.cosmo.queue.addPlaylist).toHaveBeenCalledWith(request);
    expect(window.cosmo.queue.start).not.toHaveBeenCalled();
    expect(useQueueStore.getState().items).toEqual([song]);

    vi.mocked(window.cosmo.queue.addPlaylist).mockResolvedValue({
      ok: false,
      error: { code: 'VALIDATION_ERROR', message: 'Invalid playlist selection.' }
    });
    expect(await useQueueStore.getState().addPlaylist(request)).toBeUndefined();
    expect(useQueueStore.getState().error).toBe('Invalid playlist selection.');
    expect(useQueueStore.getState().items).toEqual([song]);
  });
});

describe('useQueueStore runtime progress', () => {
  it('hydrates active progress without overriding newer updates received before the read', async () => {
    const one = queueItem('one', 'active');
    const two = queueItem('two', 'active');
    const progress: DownloadProgress = { stage: 'downloading', stageLabel: '', percentage: 25 };
    const mock = installQueueMock({
      items: [one, two],
      paused: false,
      progressById: { one: progress, two: progress }
    });
    const store = useQueueStore.getState();
    const loading = store.load();
    store.subscribe();
    mock.emitProgress({
      itemId: two.id,
      progress: { ...progress, percentage: 75 },
      cleared: false,
      updatedAt: two.updatedAt
    });
    await loading;
    expect(useQueueStore.getState().progressById).toEqual({
      one: progress,
      two: { ...progress, percentage: 75 }
    });
    const reloading = store.load();
    mock.emitSnapshot({ items: [], paused: true });
    await reloading;
    expect(useQueueStore.getState().items).toEqual([]);
    expect(useQueueStore.getState().progressById).toEqual({});
  });

  it('reads the run counter from snapshots and forwards only the IDs that were confirmed', async () => {
    const active = queueItem('transfer', 'active');
    const snapshot = {
      items: [active],
      activeItemId: active.id,
      paused: false,
      run: { position: 2, total: 2 }
    };
    const mock = installQueueMock(snapshot);
    await useQueueStore.getState().load();
    useQueueStore.getState().subscribe();
    expect(useQueueStore.getState().run).toEqual(snapshot.run);
    mock.emitSnapshot({ ...snapshot, run: { position: 2, total: 3 } });
    expect(useQueueStore.getState().run).toEqual({ position: 2, total: 3 });
    vi.mocked(window.cosmo.queue.cancelActive).mockResolvedValue(ok({ items: [], paused: true }));
    await useQueueStore.getState().cancelActive([active.id]);
    expect(window.cosmo.queue.cancelActive).toHaveBeenCalledExactlyOnceWith([active.id]);
    expect(useQueueStore.getState().run).toBeUndefined();
    await useQueueStore.getState().cancelActive();
    expect(window.cosmo.queue.cancelActive).toHaveBeenLastCalledWith();
  });

  it('skips only the requested download and preserves progress for the other active items', async () => {
    const one = queueItem('one', 'active');
    const two = queueItem('two', 'active');
    const snapshot = { items: [one, two], activeItemId: one.id, paused: false };
    const queue = installQueueMock(snapshot);
    await useQueueStore.getState().load();
    useQueueStore.getState().subscribe();
    for (const item of snapshot.items) {
      queue.emitProgress({
        itemId: item.id,
        progress: { stage: 'downloading', stageLabel: 'Downloading', percentage: 42 },
        updatedAt: item.updatedAt,
        cleared: false
      });
    }
    expect(Object.keys(useQueueStore.getState().progressById)).toEqual([one.id, two.id]);
    vi.mocked(window.cosmo.queue.skipActive).mockResolvedValue(ok({ ...snapshot, items: [one] }));
    await useQueueStore.getState().skipActive(two.id);
    expect(window.cosmo.queue.skipActive).toHaveBeenCalledWith(two.id);
    expect(useQueueStore.getState().progressById[one.id]?.percentage).toBe(42);
    expect(useQueueStore.getState().progressById[two.id]).toBeUndefined();
  });

  it('merges queue progress into progressById without replacing the item list', async () => {
    const activeItem = queueItem('item-1', 'active');
    const queueMock = installQueueMock({
      items: [activeItem],
      activeItemId: activeItem.id,
      paused: false
    });

    await useQueueStore.getState().load();
    useQueueStore.getState().subscribe();

    const initialItems = useQueueStore.getState().items;
    const progress: DownloadProgress = {
      stage: 'downloading',
      stageLabel: 'Downloading',
      percentage: 42,
      logPath: '/logs/item-1.log'
    };

    queueMock.emitProgress({
      itemId: activeItem.id,
      progress,
      logPath: progress.logPath,
      updatedAt: '2026-01-01T00:00:05.000Z',
      cleared: false
    });

    expect(useQueueStore.getState().items).toBe(initialItems);
    expect(useQueueStore.getState().progressById[activeItem.id]).toEqual(progress);
  });

  it('clears runtime progress when snapshots pause, fail, or remove an item', async () => {
    const activeItem = queueItem('item-1', 'active');
    const queueMock = installQueueMock({
      items: [activeItem],
      activeItemId: activeItem.id,
      paused: false
    });

    await useQueueStore.getState().load();
    useQueueStore.getState().subscribe();

    queueMock.emitProgress({
      itemId: activeItem.id,
      progress: {
        stage: 'downloading',
        stageLabel: 'Downloading',
        percentage: 12,
        logPath: '/logs/item-1.log'
      },
      logPath: '/logs/item-1.log',
      updatedAt: '2026-01-01T00:00:05.000Z',
      cleared: false
    });
    expect(useQueueStore.getState().progressById[activeItem.id]?.percentage).toBe(12);

    queueMock.emitSnapshot({
      items: [{ ...activeItem, status: 'paused', logPath: '/logs/item-1.log' }],
      activeItemId: undefined,
      paused: true
    });
    expect(useQueueStore.getState().progressById[activeItem.id]).toBeUndefined();

    queueMock.emitProgress({
      itemId: activeItem.id,
      progress: {
        stage: 'downloading',
        stageLabel: 'Downloading',
        percentage: 24
      },
      logPath: '/logs/item-1.log',
      updatedAt: '2026-01-01T00:00:10.000Z',
      cleared: false
    });

    queueMock.emitSnapshot({
      items: [{ ...activeItem, status: 'failed', error: 'ffmpeg failed' }],
      activeItemId: undefined,
      paused: false
    });
    expect(useQueueStore.getState().progressById[activeItem.id]).toBeUndefined();

    queueMock.emitProgress({
      itemId: activeItem.id,
      progress: {
        stage: 'downloading',
        stageLabel: 'Downloading',
        percentage: 90
      },
      logPath: '/logs/item-1.log',
      updatedAt: '2026-01-01T00:00:15.000Z',
      cleared: false
    });

    queueMock.emitSnapshot({
      items: [],
      activeItemId: undefined,
      paused: false
    });
    expect(useQueueStore.getState().progressById[activeItem.id]).toBeUndefined();
  });

  it('clears runtime progress immediately when a cleared progress event arrives', async () => {
    const activeItem = queueItem('item-1', 'active');
    const queueMock = installQueueMock({
      items: [activeItem],
      activeItemId: activeItem.id,
      paused: false
    });

    await useQueueStore.getState().load();
    useQueueStore.getState().subscribe();

    queueMock.emitProgress({
      itemId: activeItem.id,
      progress: {
        stage: 'downloading',
        stageLabel: 'Downloading',
        percentage: 64
      },
      logPath: '/logs/item-1.log',
      updatedAt: '2026-01-01T00:00:05.000Z',
      cleared: false
    });
    queueMock.emitProgress({
      itemId: activeItem.id,
      progress: undefined,
      logPath: '/logs/item-1.log',
      updatedAt: '2026-01-01T00:00:06.000Z',
      cleared: true
    });

    expect(useQueueStore.getState().progressById[activeItem.id]).toBeUndefined();
  });
});
