import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type {
  AppSettings,
  DownloadHistoryEntry,
  ExportSettings,
  HistoryChangedEvent,
  HistoryListRequest,
  HistoryListResult,
  IpcResult,
  VideoMetadata
} from '@shared/types';
import { startSelectedDownload } from '@renderer/lib/startDownload';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useHistoryStore } from '@renderer/stores/historyStore';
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

function historyEntry(id: string, index: number): DownloadHistoryEntry {
  return {
    id,
    metadata: metadata(id),
    exportSettings: DEFAULT_EXPORT_SETTINGS,
    settings,
    status: 'completed',
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 30 - index)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 30 - index)).toISOString()
  };
}

function createEntries(count: number): DownloadHistoryEntry[] {
  return Array.from({ length: count }, (_value, index) => historyEntry(`item-${index + 1}`, index));
}

function flushAsyncWork(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function installHistoryMock(initialEntries: DownloadHistoryEntry[]): {
  getMock: ReturnType<typeof vi.fn>;
  updateExportSettingsMock: ReturnType<typeof vi.fn>;
  emitChanged: (visibilityChanged?: boolean) => void;
  prependEntries: (...entries: DownloadHistoryEntry[]) => void;
  replaceEntries: (entries: DownloadHistoryEntry[]) => void;
} {
  let entries = [...initialEntries];
  let onChanged: ((event: HistoryChangedEvent) => void) | null = null;

  const getMock = vi.fn(async ({ offset, limit, includeEntryId }: HistoryListRequest) => {
    const page = entries.slice(offset, offset + limit);
    return ok<HistoryListResult>({
      entries: page,
      totalCount: entries.length,
      selectedEntry: entries.find((entry) => entry.id === includeEntryId && !page.includes(entry))
    });
  });

  const removeMock = vi.fn(async ({ entryId }: { entryId: string }) => {
    entries = entries.filter((entry) => entry.id !== entryId);
    return ok<null>(null);
  });
  const updateExportSettingsMock = vi.fn(
    async ({ entryId, exportSettings }: { entryId: string; exportSettings: ExportSettings }) => {
      entries = entries.map((entry) =>
        entry.id === entryId ? { ...entry, exportSettings } : entry
      );
      return ok(entries.find((entry) => entry.id === entryId) ?? entries[0]);
    }
  );

  vi.stubGlobal('window', {
    cosmo: {
      history: {
        get: getMock,
        remove: removeMock,
        updateExportSettings: updateExportSettingsMock,
        removeMany: vi.fn(async ({ entryIds }: { entryIds: string[] }) => {
          const selectedIds = new Set(entryIds);
          entries = entries.filter((entry) => !selectedIds.has(entry.id));
          return ok<null>(null);
        }),
        clear: vi.fn(async () => {
          entries = [];
          return ok<null>(null);
        }),
        recordFetch: vi.fn(),
        requeue: vi.fn(async () => ok(null)),
        openOutput: vi.fn(async () => ok(null)),
        openMedia: vi.fn(async () => ok(null)),
        openFolder: vi.fn(async () => ok(null)),
        copySource: vi.fn(async () => ok(null)),
        onChanged: vi.fn((listener: (event: HistoryChangedEvent) => void) => {
          onChanged = listener;
          return () => {
            onChanged = null;
          };
        })
      }
    }
  });

  return {
    getMock,
    updateExportSettingsMock,
    emitChanged: (visibilityChanged) =>
      onChanged?.({ totalCount: entries.length, visibilityChanged }),
    prependEntries: (...nextEntries) => {
      entries = [...nextEntries, ...entries];
    },
    replaceEntries: (nextEntries) => {
      entries = [...nextEntries];
    }
  };
}

beforeEach(() => {
  vi.unstubAllGlobals();
  useHistoryStore.setState({
    entries: [],
    totalCount: 0,
    storedCount: 0,
    loadedCount: 0,
    isSubscribed: false,
    isLoadingInitial: false,
    isLoadingMore: false,
    hasOpenedPanel: false,
    error: undefined
  });
  useUiStore.setState({
    activeContent: 'exportSettings',
    activeExportTarget: null,
    previewExportSettings: DEFAULT_EXPORT_SETTINGS,
    lastEditableExportSettings: DEFAULT_EXPORT_SETTINGS
  });
  useQueueStore.setState(useQueueStore.getInitialState(), true);
});

describe('useHistoryStore requeue', () => {
  it('loads each stable record once with incremental offsets', async () => {
    const mock = installHistoryMock(createEntries(1000));
    await useHistoryStore.getState().load();
    for (let index = 1; index < 100; index++) await useHistoryStore.getState().loadMore();
    expect(mock.getMock.mock.calls.map(([page]) => [page.offset, page.limit])).toEqual(
      Array.from({ length: 100 }, (_, index) => [index * 10, 10])
    );
    expect(new Set(useHistoryStore.getState().entries.map((entry) => entry.id)).size).toBe(1000);
  });
  it('treats a skipped duplicate as a quiet cancellation and returns false to the caller', async () => {
    installHistoryMock(createEntries(1));
    useHistoryStore.setState({ error: 'old error' });
    vi.mocked(window.cosmo.history.requeue).mockResolvedValueOnce({
      ok: false,
      error: { code: 'CANCELLED', message: 'Duplicate queue item skipped.' }
    });
    expect(await useHistoryStore.getState().requeue('item-1')).toBe(false);
    expect(useHistoryStore.getState().error).toBeUndefined();
  });

  it('still shows an error if the history entry is missing', async () => {
    installHistoryMock([]);
    vi.mocked(window.cosmo.history.requeue).mockResolvedValueOnce({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'Entry not found.' }
    });
    expect(await useHistoryStore.getState().requeue('missing')).toBe(false);
    expect(useHistoryStore.getState().error).toBe('Entry not found.');
  });
});

describe('useHistoryStore paging', () => {
  it.each([100, 500, 1000, 5000])(
    'pages %i records across a completion without losing the selection',
    async (count) => {
      const mock = installHistoryMock(createEntries(count));
      const state = useHistoryStore.getState();
      state.subscribe();
      state.markOpened();
      await state.load();
      const target = { type: 'history', entryId: 'item-5' } as const;
      useUiStore.setState({ activeExportTarget: target });
      for (let page = 1; page < count / 10; page++) {
        if (page === count / 20) {
          mock.prependEntries(historyEntry('completed-now', 0));
          mock.emitChanged();
          await flushAsyncWork();
        }
        await state.loadMore();
      }
      const { entries, loadedCount } = useHistoryStore.getState();
      expect(loadedCount).toBe(count + 1);
      expect(entries[0].id).toBe('completed-now');
      expect(entries.at(-1)?.id).toBe('item-' + count);
      expect(new Set(entries.map((e) => e.id)).size).toBe(count + 1);
      expect(useUiStore.getState().activeExportTarget).toEqual(target);
      const pages = await Promise.all(mock.getMock.mock.results.map((result) => result.value));
      // Only the change in ordering should require the already loaded prefix.
      expect(pages.reduce((n, page) => n + page.data.entries.length, 0)).toBe(
        count + count / 2 + 1
      );
      if (process.env.COSMO_PROFILE)
        console.log({
          count,
          requests: pages.length,
          bytes: Buffer.byteLength(JSON.stringify(pages))
        });
    }
  );

  it('loads only the newest 10 history entries at startup', async () => {
    const historyMock = installHistoryMock(createEntries(25));

    await useHistoryStore.getState().load();

    expect(historyMock.getMock).toHaveBeenCalledWith({ offset: 0, limit: 10 });
    expect(useHistoryStore.getState().entries).toHaveLength(10);
    expect(useHistoryStore.getState().totalCount).toBe(25);
    expect(useHistoryStore.getState().loadedCount).toBe(10);
  });

  it('retains the stored count when all rows are hidden and pages when categories reappear', async () => {
    const history = installHistoryMock([]);
    history.getMock.mockResolvedValueOnce(ok({ entries: [], storedCount: 45, totalCount: 0 }));
    const store = useHistoryStore.getState();
    await store.load();
    store.subscribe();
    store.markOpened();
    expect(useHistoryStore.getState()).toMatchObject({ storedCount: 45, totalCount: 0 });
    history.replaceEntries(createEntries(45));
    history.emitChanged(true);
    await flushAsyncWork();
    expect(history.getMock).toHaveBeenLastCalledWith({ offset: 0, limit: 10 });
    expect(useHistoryStore.getState()).toMatchObject({
      storedCount: 45,
      totalCount: 45,
      loadedCount: 10
    });
  });

  it('keeps an older search selection available across updates without skipping or duplicating rows', async () => {
    const history = installHistoryMock(createEntries(25));
    const store = useHistoryStore.getState();
    await store.load();
    store.subscribe();
    expect(await store.ensureEntry('item-23')).toBe(true);
    expect(useHistoryStore.getState().loadedCount).toBe(10);
    expect(useHistoryStore.getState().entries).toHaveLength(11);
    const target = { type: 'history' as const, entryId: 'item-23' };
    useUiStore.getState().setActiveExportTarget(target);
    history.emitChanged();
    await flushAsyncWork();
    expect(useUiStore.getState().activeExportTarget).toEqual(target);
    expect(useHistoryStore.getState().entries.at(-1)?.id).toBe(target.entryId);
    store.markOpened();
    await store.loadMore();
    expect(useHistoryStore.getState().loadedCount).toBe(20);
    await store.loadMore();
    expect(useHistoryStore.getState().entries).toEqual(createEntries(25));
    expect(await store.ensureEntry('deleted')).toBe(false);
  });

  it('loads 10 more entries when requested after the panel has opened', async () => {
    const historyMock = installHistoryMock(createEntries(25));

    await useHistoryStore.getState().load();
    useHistoryStore.getState().markOpened();
    await useHistoryStore.getState().loadMore();

    expect(historyMock.getMock).toHaveBeenLastCalledWith({ offset: 10, limit: 10 });
    expect(useHistoryStore.getState().entries).toHaveLength(20);
    expect(useHistoryStore.getState().loadedCount).toBe(20);
  });

  it('retains a save acknowledged while an additional page is in flight', async () => {
    const entries = createEntries(12);
    entries[0].status = 'fetched';
    const mock = installHistoryMock(entries);
    const store = useHistoryStore.getState();
    await store.load();
    const next = Promise.withResolvers<IpcResult<HistoryListResult>>();
    mock.getMock.mockReturnValueOnce(next.promise);
    const page = store.loadMore();
    const settings = { ...DEFAULT_EXPORT_SETTINGS, outputFormat: 'mp3' as const };
    await store.updateExportSettings(entries[0].id, settings);
    next.resolve(ok({ entries: entries.slice(10), totalCount: entries.length }));
    await page;
    expect(useHistoryStore.getState().entries[0].exportSettings).toEqual(settings);
    expect(useHistoryStore.getState().loadedCount).toBe(entries.length);
    expect(mock.getMock).toHaveBeenLastCalledWith({ offset: 10, limit: 2 });
  });

  it('does not requeue or download after an in-flight edit is rejected', async () => {
    const entry = { ...historyEntry('edited', 0), status: 'fetched' as const };
    const mock = installHistoryMock([entry]);
    const store = useHistoryStore.getState();
    await store.load();
    mock.updateExportSettingsMock.mockResolvedValueOnce({
      ok: false,
      error: { code: 'VALIDATION_ERROR', message: 'Edit rejected.' }
    });
    const edit = store.updateExportSettings(entry.id, {
      ...entry.exportSettings,
      outputFormat: 'mp3'
    });
    const requeue = store.requeue(entry.id);
    const resume = vi.fn(async () => {});
    useQueueStore.setState({ resume });
    const download = startSelectedDownload(
      { ...entry, target: { type: 'history', entryId: entry.id } },
      settings
    );
    await edit;
    expect(await requeue).toBe(false);
    await download;
    expect(resume).not.toHaveBeenCalled();
    expect(window.cosmo.history.requeue).not.toHaveBeenCalled();
    expect(mock.getMock).toHaveBeenLastCalledWith({
      offset: 0,
      limit: 0,
      includeEntryId: entry.id
    });
    expect(useHistoryStore.getState().entries[0].exportSettings).toEqual(entry.exportSettings);
    expect(useHistoryStore.getState().error).toBe('Edit rejected.');
  });

  it('keeps only the latest 10 entries on live updates before History is first opened', async () => {
    const historyMock = installHistoryMock(createEntries(25));

    await useHistoryStore.getState().load();
    useHistoryStore.getState().subscribe();

    historyMock.prependEntries(historyEntry('newest', -1));
    historyMock.emitChanged();
    await flushAsyncWork();

    expect(historyMock.getMock).toHaveBeenLastCalledWith({ offset: 0, limit: 10 });
    expect(useHistoryStore.getState().entries).toHaveLength(10);
    expect(useHistoryStore.getState().entries[0]?.id).toBe('newest');
  });

  it('preserves the already loaded range on live updates after History has opened', async () => {
    const historyMock = installHistoryMock(createEntries(25));

    await useHistoryStore.getState().load();
    useHistoryStore.getState().subscribe();
    useHistoryStore.getState().markOpened();
    await useHistoryStore.getState().loadMore();

    historyMock.prependEntries(historyEntry('newest-1', -1), historyEntry('newest-2', -2));
    historyMock.emitChanged();
    await flushAsyncWork();

    expect(historyMock.getMock).toHaveBeenLastCalledWith({ offset: 0, limit: 22 });
    expect(useHistoryStore.getState().entries).toHaveLength(22);
    expect(useHistoryStore.getState().entries[0]?.id).toBe('newest-1');
    expect(useHistoryStore.getState().entries[1]?.id).toBe('newest-2');
    expect(useHistoryStore.getState().entries[21]?.id).toBe('item-20');
  });

  it('refreshes the visible range after remove without waiting for a change event', async () => {
    const historyMock = installHistoryMock(createEntries(25));

    await useHistoryStore.getState().load();
    await useHistoryStore.getState().remove('item-1');

    expect(historyMock.getMock).toHaveBeenLastCalledWith({ offset: 0, limit: 10 });
    expect(useHistoryStore.getState().entries[0]?.id).toBe('item-2');
    expect(useHistoryStore.getState().totalCount).toBe(24);
  });

  it('clears the active history selection when a refresh removes that entry from the loaded range', async () => {
    const historyMock = installHistoryMock(createEntries(25));

    await useHistoryStore.getState().load();
    useHistoryStore.getState().subscribe();
    useHistoryStore.getState().markOpened();
    await useHistoryStore.getState().loadMore();
    useUiStore.getState().setActiveExportTarget({ type: 'history', entryId: 'item-15' });

    historyMock.replaceEntries(createEntries(5));
    historyMock.emitChanged();
    await flushAsyncWork();

    expect(useUiStore.getState().activeExportTarget).toBeNull();
    expect(useHistoryStore.getState().entries).toHaveLength(5);
  });

  it('persists edited export settings onto the selected history entry', async () => {
    const initialEntry = {
      ...historyEntry('editable-item', 0),
      status: 'fetched' as const
    };
    const historyMock = installHistoryMock([initialEntry]);
    useHistoryStore.setState({
      entries: [initialEntry],
      totalCount: 1,
      loadedCount: 1,
      isSubscribed: false,
      isLoadingInitial: false,
      isLoadingMore: false,
      hasOpenedPanel: true,
      error: undefined
    });

    const nextSettings: ExportSettings = {
      ...DEFAULT_EXPORT_SETTINGS,
      outputFormat: 'mkv'
    };

    await useHistoryStore.getState().updateExportSettings(initialEntry.id, nextSettings);

    expect(historyMock.updateExportSettingsMock).toHaveBeenCalledWith({
      entryId: initialEntry.id,
      exportSettings: nextSettings
    });
    expect(useHistoryStore.getState().entries[0]?.exportSettings.outputFormat).toBe('mkv');
  });

  it('flushes in-flight history export settings before starting a queued history download', async () => {
    const initialEntry = {
      ...historyEntry('history-download-item', 0),
      status: 'fetched' as const
    };
    const historyMock = installHistoryMock([initialEntry]);
    const resume = vi.fn(async () => {});
    useHistoryStore.setState({
      entries: [initialEntry],
      totalCount: 1,
      loadedCount: 1,
      isSubscribed: false,
      isLoadingInitial: false,
      isLoadingMore: false,
      hasOpenedPanel: true,
      error: undefined
    });
    useQueueStore.setState({ resume });

    const nextSettings: ExportSettings = {
      ...DEFAULT_EXPORT_SETTINGS,
      outputFormat: 'webm'
    };

    void useHistoryStore.getState().updateExportSettings(initialEntry.id, nextSettings);
    await startSelectedDownload(
      { ...initialEntry, target: { type: 'history', entryId: initialEntry.id } },
      settings
    );

    expect(historyMock.updateExportSettingsMock).toHaveBeenCalledWith({
      entryId: initialEntry.id,
      exportSettings: nextSettings
    });
    expect(window.cosmo.history.requeue).toHaveBeenCalledWith({ entryId: initialEntry.id });
    expect(resume).toHaveBeenCalledOnce();
    expect(historyMock.updateExportSettingsMock.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(window.cosmo.history.requeue).mock.invocationCallOrder[0]
    );
  });
});
