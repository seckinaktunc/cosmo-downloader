import { currentDesktop } from '../lib/platform';
import type { CosmoApi } from '../../src/preload';
import { searchLibrary } from '../../src/main/services/localSearch';
import { fail, ok } from '../../src/main/utils/ipcResult';
import { createDefaultSettings } from '@shared/defaults';
import { readExportPreferences } from '@shared/exportPreferences';
import { downloadDirectory, formatFileName } from '@shared/fileNaming';
import { isHistoryEntryEditable, isHistoryEntryVisible } from '@shared/historyEntryCapabilities';
import { isQueueDuplicateCandidate, playlistKey, summarizePlaylist } from '@shared/playlist';
import { movePendingItems, removeManyQueueItems } from '@shared/queueModel';
import { DEFAULT_SEARCH_SETTINGS, SEARCH_PAGE_SIZE } from '@shared/search';
import type {
  AppSettings,
  DownloadHistoryEntry,
  DownloadLogAppend,
  DownloadProgress,
  HistoryChangedEvent,
  MediaLogSource,
  MetadataFetchLifecycleEvent,
  QueueAddRequest,
  QueueItem,
  QueueProgressEvent,
  QueueSnapshot
} from '@shared/types';
import { formatRate } from '@renderer/lib/downloadProgress';
import { estimateFileSize } from '@renderer/lib/mediaDetails';
import { buildOutputPath, getEffectiveSavePath } from '@renderer/lib/outputPath';
import { DEMO_URL, findSamples, isSampleArtwork, sampleMetadata } from './fixtures';

function channel<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    subscribe(listener: (value: T) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(value: T) {
      for (const listener of listeners) listener(structuredClone(value));
    }
  };
}

const now = () => new Date().toISOString();
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const noEvent = () => () => {};
const ignore = async () => ok(null);
const desktopOnly = async () => fail('UNKNOWN', 'Available in the desktop app.');

function defaults(): AppSettings {
  return {
    ...createDefaultSettings('~/Downloads'),
    lastMediaTab: 'queue',
    // The embedded renderer has no native duplicate confirmation dialog.
    duplicateQueueItems: 'allow',
    automaticUpdates: false,
    autoUpdateEngine: false,
    desktopNotifications: false
  };
}

function sizeOf({ metadata, exportSettings }: QueueItem | DownloadHistoryEntry) {
  const seconds =
    (exportSettings.trimEndSeconds ?? metadata.duration ?? 1) - exportSettings.trimStartSeconds;
  return Math.max(1, Math.round(estimateFileSize(metadata, exportSettings) ?? seconds * 176_400));
}

// All state belongs to one frame. Reloading it discards the demo, including its timers.
export function createDemoApi(): CosmoApi {
  const desktop = currentDesktop();
  let settings = defaults();
  let preferences = readExportPreferences(null);
  let search = structuredClone(DEFAULT_SEARCH_SETTINGS);
  let clipboard = DEMO_URL;
  let queue: QueueItem[] = [];
  let history: DownloadHistoryEntry[] = [];
  let paused = true;
  let started = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const ticks = new Map<string, number>();
  const searches = new Set<string>();
  const previews = new Set<string>();
  const snapshots = channel<QueueSnapshot>();
  const progress = channel<QueueProgressEvent>();
  const changes = channel<HistoryChangedEvent>();
  const lifecycle = channel<MetadataFetchLifecycleEvent>();
  const appends = channel<DownloadLogAppend>();
  const logs = new Map<string, string>();
  let latest: MediaLogSource | null = null;

  function log(source: MediaLogSource, line: string) {
    latest = source;
    const { logPath } = source;
    const text = (logs.get(logPath) ?? '') + line + '\n';
    logs.set(logPath, text);
    appends.emit({
      logPath,
      lines: [line],
      timestamp: now(),
      endOffset: new TextEncoder().encode(text).length
    });
  }

  function visibleHistory() {
    return history.filter((row) => isHistoryEntryVisible(row.status, settings.historyVisibility));
  }

  function historyChanged(visibilityChanged = false) {
    if (settings.historyLimitItems > 0) {
      history = history.filter(
        (entry, index) => index < settings.historyLimitItems || entry.status === 'started'
      );
    }
    changes.emit({ totalCount: visibleHistory().length, visibilityChanged });
  }

  function removeHistory(ids: string[]) {
    history = history.filter((entry) => !ids.includes(entry.id));
    historyChanged();
    return ok(null);
  }

  function snapshot(includeProgress = false): QueueSnapshot {
    const activeItemId = queue.find((item) => item.status === 'active')?.id;
    const pending = queue.filter((item) => item.status === 'pending').length;
    const progressById: Record<string, DownloadProgress> = {};
    const items = queue.map(({ progress, ...item }) => {
      if (includeProgress && progress) progressById[item.id] = progress;
      return item;
    });
    return structuredClone({
      items,
      progressById: includeProgress ? progressById : undefined,
      activeItemId,
      paused,
      run: activeItemId ? { position: started, total: started + pending } : undefined
    });
  }

  function begin(item: QueueItem) {
    const timestamp = now();
    started++;
    item.status = 'active';
    item.updatedAt = timestamp;
    item.logPath = 'download-' + crypto.randomUUID() + '.log';
    ticks.set(item.id, 0);
    log(
      { source: 'queue', title: item.metadata.title, logPath: item.logPath },
      '[demo] Preparing ' + item.metadata.title
    );
    if (settings.recordHistory !== false) {
      const previous = history.find(
        (row) => row.status === 'fetched' && row.metadata.requestId === item.metadata.requestId
      );
      const entry: DownloadHistoryEntry = {
        id: previous?.id ?? crypto.randomUUID(),
        queueItemId: item.id,
        metadata: item.metadata,
        exportSettings: item.exportSettings,
        settings: item.settings,
        status: 'started',
        logPath: item.logPath,
        createdAt: previous?.createdAt ?? timestamp,
        updatedAt: timestamp
      };
      item.historyEntryId = entry.id;
      history = [entry, ...history.filter((row) => row.id !== entry.id)];
      historyChanged();
    }
  }

  function settle(item: QueueItem, status: 'completed' | 'cancelled' | 'paused') {
    ticks.delete(item.id);
    item.status = status;
    item.updatedAt = now();
    item.progress = undefined;
    if (status === 'completed') {
      item.outputPath = getEffectiveSavePath(
        item.requestedOutputPath,
        item.exportSettings.outputFormat,
        item.settings.createFolderPerDownload
      );
    }
    if (item.logPath) {
      log(
        { source: 'history', title: item.metadata.title, logPath: item.logPath },
        '[demo] Simulation ' + status + '. No file was written.'
      );
    }
    const entry = history.find((row) => row.id === item.historyEntryId && row.status === 'started');
    if (entry) {
      entry.status = status === 'completed' ? status : 'cancelled';
      entry.outputPath = item.outputPath;
      entry.updatedAt = item.updatedAt;
      historyChanged();
    }
    progress.emit({ itemId: item.id, updatedAt: item.updatedAt, cleared: true });
  }

  // Six ticks of preparation, 32 of transfer and 12 of processing.
  function advance() {
    let changed = false;
    for (const item of queue) {
      if (item.status !== 'active' || !item.logPath) continue;
      const tick = (ticks.get(item.id) ?? 0) + 1;
      ticks.set(item.id, tick);
      if (tick <= 6) continue;
      if (tick > 50) {
        settle(item, 'completed');
        changed = true;
        continue;
      }
      const processing = tick > 38;
      const fraction = processing ? (tick - 38) / 12 : (tick - 6) / 32;
      const totalBytes = sizeOf(item);
      const value: DownloadProgress = {
        queuedItemId: item.id,
        stage: processing ? 'processing' : 'downloading',
        stageLabel: processing ? 'Processing' : 'Downloading',
        percentage: Math.round(100 * fraction),
        logPath: item.logPath,
        totalBytes,
        downloadedBytes: processing ? totalBytes : Math.round(fraction * totalBytes),
        speed: processing ? undefined : formatRate(totalBytes / 3.2),
        eta: tick < 50 ? '00:0' + Math.ceil((50 - tick) / 10) : undefined
      };
      item.progress = value;
      item.updatedAt = now();
      progress.emit({
        itemId: item.id,
        progress: value,
        updatedAt: item.updatedAt,
        cleared: false
      });
      if (processing ? tick === 39 : (tick - 6) % 8 === 0) {
        log(
          { source: 'queue', title: item.metadata.title, logPath: item.logPath },
          processing
            ? '[demo] Processing ' + item.exportSettings.outputFormat.toUpperCase()
            : '[download] ' + value.percentage + '%'
        );
      }
    }
    if (changed) publish();
  }

  function publish() {
    queue = queue.filter(
      (item) =>
        item.status !== 'cancelled' &&
        (!settings.removeCompletedItems || item.status !== 'completed')
    );
    if (!paused) {
      for (const item of queue) {
        if (ticks.size >= (settings.simultaneousDownloads ?? 1)) break;
        if (item.status === 'pending') begin(item);
      }
    }
    if (!ticks.size) {
      clearInterval(timer);
      timer = undefined;
      paused = true;
      started = 0;
    } else timer ??= setInterval(advance, 100);
    const data = snapshot();
    snapshots.emit(data);
    return ok(data);
  }

  function insert(request: QueueAddRequest) {
    const { metadata, exportSettings, settings: saved } = structuredClone(request);
    const timestamp = now();
    const item: QueueItem = {
      id: crypto.randomUUID(),
      status: 'pending',
      metadata,
      exportSettings,
      settings: saved,
      requestedOutputPath:
        request.outputPath ??
        exportSettings.savePath ??
        buildOutputPath(
          downloadDirectory(saved),
          formatFileName(saved.fileNameTemplate ?? '{title}', metadata, exportSettings),
          exportSettings.outputFormat
        ),
      createdAt: timestamp,
      updatedAt: timestamp
    };
    if (settings.newItemsPosition === 'top') queue.unshift(item);
    else queue.push(item);
  }

  function add(request: QueueAddRequest) {
    const duplicate = queue.some(
      (item) =>
        isQueueDuplicateCandidate(item) &&
        playlistKey(item.metadata.url) === playlistKey(request.metadata.url)
    );
    if (duplicate && settings.duplicateQueueItems === 'skip')
      return fail('CANCELLED', 'Already queued.');
    if (duplicate && settings.duplicateQueueItems === 'ask')
      return fail('BUSY', 'Already queued. Choose Allow to add duplicates in the demo.');
    insert(request);
    return publish();
  }

  async function start() {
    paused = false;
    for (const item of queue) if (item.status === 'paused') item.status = 'pending';
    return publish();
  }

  function stop(status: 'paused' | 'cancelled', ids?: string[]) {
    if (ids) {
      const expected = new Set(ids);
      if (!expected.size || expected.size !== ticks.size || ids.some((id) => !ticks.has(id)))
        return ok(snapshot());
    }
    paused = true;
    for (const item of queue) if (item.status === 'active') settle(item, status);
    return publish();
  }

  function move(ids: string[], target: number) {
    queue = movePendingItems(queue, ids, target) ?? queue;
    return publish();
  }

  return {
    app: {
      getEnvironment: async () =>
        ok({
          name: 'Cosmo Downloader',
          version: 'Demo',
          isPackaged: false,
          platform: desktop === 'macOS' ? 'darwin' : desktop === 'Linux' ? 'linux' : 'win32',
          hardwareAccelerationAvailable: false
        })
    },
    search: {
      getSettings: async () => ok(structuredClone(search)),
      saveSettings: async (next) => {
        search = structuredClone(next);
        return ok(null);
      },
      online: async ({ query, offset, requestId }) => {
        searches.add(requestId);
        await delay(150);
        if (!searches.delete(requestId)) return fail('CANCELLED', 'Search cancelled.');
        const matches = findSamples(query);
        return ok({
          items: structuredClone(matches.slice(offset, offset + SEARCH_PAGE_SIZE)),
          hasMore: matches.length > offset + SEARCH_PAGE_SIZE
        });
      },
      cancel: async (id) => {
        searches.delete(id);
        return ok(null);
      },
      local: async (request) =>
        ok(searchLibrary(request, queue, history, settings.historyVisibility))
    },
    settings: {
      get: async () => ok(structuredClone(settings)),
      getExportPreferences: async () => ok(structuredClone(preferences)),
      saveExportPreferences: async (next) => {
        preferences = readExportPreferences(next);
        return ok(null);
      },
      update: async (update) => {
        settings = {
          ...settings,
          ...update,
          preferencesSectionsExpanded: {
            ...settings.preferencesSectionsExpanded,
            ...update.preferencesSectionsExpanded
          },
          notifyWhen: { ...settings.notifyWhen!, ...update.notifyWhen },
          historyVisibility: { ...settings.historyVisibility!, ...update.historyVisibility }
        };
        if (update.maxRecentSearches != null)
          search.recent = search.recent.slice(0, update.maxRecentSearches);
        if (update.historyVisibility || update.historyLimitItems != null) historyChanged(true);
        if (update.removeCompletedItems != null || update.simultaneousDownloads != null) publish();
        return ok(structuredClone(settings));
      },
      reset: async () => {
        settings = defaults();
        preferences = { ...readExportPreferences(null), presets: preferences.presets };
        historyChanged(true);
        publish();
        return ok(structuredClone({ settings, exportPreferences: preferences }));
      },
      chooseOutputPath: async () => ok(null)
    },
    system: { detectCookieBrowsers: async () => ok([{ id: 'none', label: 'None', exists: true }]) },
    clipboard: {
      onLink: noEvent,
      readText: async () => ok(clipboard),
      writeText: async (text) => {
        clipboard = text;
        return ok(null);
      }
    },
    thumbnail: { download: desktopOnly, copyImage: desktopOnly, openExternal: desktopOnly },
    shell: { openPath: desktopOnly },
    video: {
      onFetchLifecycle: lifecycle.subscribe,
      fetchMetadata: async ({ requestId, url }) => {
        const logPath = 'preview-' + requestId + '.log';
        const event = { requestId, url, logPath };
        previews.add(requestId);
        lifecycle.emit({ ...event, state: 'started', timestamp: now() });
        await delay(300);
        if (!previews.delete(requestId)) {
          lifecycle.emit({ ...event, state: 'cancelled', timestamp: now() });
          return { requestId, source: 'fresh', result: fail('CANCELLED', 'Preview cancelled.') };
        }
        const metadata = sampleMetadata(url, requestId);
        const message = 'This demo uses sample media. Search for Catharsis to try it.';
        log(
          { source: 'preview', title: metadata?.title ?? 'Preview', logPath },
          metadata ? '[demo] Loaded sample metadata for ' + metadata.title : message
        );
        lifecycle.emit({ ...event, state: metadata ? 'succeeded' : 'failed', timestamp: now() });
        return {
          requestId,
          source: 'fresh',
          logPath,
          result: metadata ? ok(metadata) : fail('UNSUPPORTED_URL', message)
        };
      },
      cancelMetadata: async ({ requestId }) => {
        previews.delete(requestId);
        return ok(null);
      },
      fetchScrubPreviewFragment: async ({ url }) =>
        isSampleArtwork(url) ? ok({ dataUrl: url }) : fail('NOT_FOUND', 'Preview unavailable.'),
      getCacheSummary: async () => ok({ sizeBytes: 0, hasClearableEntries: false }),
      clearCache: async () => ok({ sizeBytes: 0, hasClearableEntries: false })
    },
    logs: {
      latest: async () => ok(latest),
      read: async ({ logPath }) => {
        const content = logs.get(logPath) ?? '';
        const size = new TextEncoder().encode(content).length;
        return ok({ logPath, content, size, bytesRead: size, startOffset: 0, truncated: false });
      },
      copyAll: async ({ logPath }) => {
        clipboard = logs.get(logPath) ?? '';
        return ok(null);
      },
      onAppend: appends.subscribe,
      onReset: noEvent
    },
    queue: {
      get: async () => ok(snapshot(true)),
      add: async (request) => add(request),
      addPlaylist: async (request) => {
        const { metadata, exportSettings, indices, includeDuplicates } = request;
        const { items } = summarizePlaylist(metadata.playlist?.entries ?? [], queue, indices);
        let added = 0;
        for (const { entry, duplicate } of items) {
          if (duplicate && !includeDuplicates) continue;
          const track = sampleMetadata(entry.url, crypto.randomUUID());
          if (!track) continue;
          insert({
            metadata: track,
            settings: request.settings,
            exportSettings: { ...exportSettings, savePath: undefined }
          });
          added++;
        }
        publish();
        return ok({ snapshot: snapshot(), added, skipped: indices.length - added });
      },
      start,
      resume: start,
      pause: async () => stop('paused'),
      cancelActive: async (ids) => stop('cancelled', ids),
      skipActive: async (id) => {
        const item = queue.find((row) => row.status === 'active' && (!id || id === row.id));
        if (item) settle(item, 'cancelled');
        return publish();
      },
      remove: async ({ itemId }) => {
        queue = removeManyQueueItems(queue, [itemId]);
        return publish();
      },
      removeMany: async ({ itemIds }) => {
        queue = removeManyQueueItems(queue, itemIds);
        return publish();
      },
      clear: async () => {
        queue = queue.filter((row) => row.status === 'active');
        return publish();
      },
      reorder: async ({ itemId, direction }) =>
        move([itemId], queue.findIndex((row) => row.id === itemId) + (direction === 'up' ? -1 : 1)),
      move: async ({ itemId, targetIndex }) => move([itemId], targetIndex),
      moveMany: async ({ itemIds, targetIndex }) => move(itemIds, targetIndex),
      retry: async ({ itemId }) => {
        const item = queue.find((row) => row.id === itemId);
        if (item && (item.status === 'failed' || item.status === 'paused')) item.status = 'pending';
        return publish();
      },
      updateExportSettings: async ({ itemId, exportSettings }) => {
        const item = queue.find((row) => row.id === itemId);
        if (!item || item.status === 'active' || item.status === 'completed')
          return fail('BUSY', 'This item cannot be edited.');
        item.exportSettings = structuredClone(exportSettings);
        item.requestedOutputPath = exportSettings.savePath;
        item.updatedAt = now();
        return ok(exportSettings);
      },
      onSnapshot: snapshots.subscribe,
      onProgress: progress.subscribe
    },
    history: {
      get: async ({ offset, limit, includeEntryId }) => {
        const visible = visibleHistory();
        const entries = visible.slice(offset, offset + limit);
        const selectedEntry = visible.find((row) => row.id === includeEntryId);
        return ok(
          structuredClone({
            entries,
            totalCount: visible.length,
            storedCount: history.length,
            selectedEntry:
              selectedEntry && !entries.includes(selectedEntry) ? selectedEntry : undefined
          })
        );
      },
      recordFetch: async (request) => {
        const entry = {
          ...structuredClone(request),
          id: crypto.randomUUID(),
          createdAt: now(),
          updatedAt: now()
        };
        if (settings.recordHistory !== false) {
          history.unshift(entry);
          historyChanged();
        }
        return ok(structuredClone(entry));
      },
      remove: async ({ entryId }) => removeHistory([entryId]),
      removeMany: async ({ entryIds }) => removeHistory(entryIds),
      clear: async () => {
        history = [];
        historyChanged();
        return ok(null);
      },
      requeue: async ({ entryId }) => {
        const entry = history.find((row) => row.id === entryId);
        return entry && entry.status !== 'fetch_failed'
          ? add(entry)
          : fail('NOT_FOUND', 'Unavailable item.');
      },
      updateExportSettings: async ({ entryId, exportSettings }) => {
        const entry = history.find((row) => row.id === entryId);
        if (!entry || !isHistoryEntryEditable(entry.status))
          return fail('BUSY', 'This item cannot be edited.');
        entry.exportSettings = structuredClone(exportSettings);
        entry.updatedAt = now();
        return ok(structuredClone(entry));
      },
      getFileSize: async ({ entryId }) => {
        const entry = history.find((row) => row.id === entryId);
        return ok(entry?.status === 'completed' ? sizeOf(entry) : null);
      },
      openMedia: desktopOnly,
      openFolder: desktopOnly,
      openOutput: desktopOnly,
      copySource: async ({ entryId }) => {
        const entry = history.find((row) => row.id === entryId);
        if (entry) clipboard = entry.metadata.url;
        return ok(null);
      },
      onChanged: changes.subscribe
    },
    updates: {
      getState: async () => ok({ status: 'idle' }),
      checkNow: async () => ok({ status: 'not_available', checkedAt: now() }),
      checkEngine: async () => ok({ status: 'current', currentVersion: 'Demo' }),
      download: desktopOnly,
      install: desktopOnly,
      onState: noEvent,
      onSplashEvent: noEvent,
      continueWithoutUpdate: ignore,
      openReleasePage: desktopOnly
    },
    window: {
      minimize: ignore,
      toggleMaximize: ignore,
      close: ignore,
      onTitleBarMouseDown: noEvent,
      setAlwaysOnTop: ignore,
      setCompactMode: async (request) => {
        const height = request.enabled ? request.contentHeight : null;
        if (window.frameElement)
          window.parent.postMessage({ type: 'cosmo:compact-height', height }, location.origin);
        return ok(null);
      },
      setMinimumHeight: async (height) => {
        // Like Electron, leave the fitted size alone while enlarged or compact.
        // Read the current frame state synchronously, before resize observers run.
        const frame = window.frameElement;
        if (!frame || settings.compactMode || frame.closest('[data-maximized="true"]'))
          return ok(false);
        window.parent.postMessage({ type: 'cosmo:fitted-height', height }, location.origin);
        return ok(true);
      }
    }
  };
}
