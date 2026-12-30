import { confirmedHistoryRemoval } from '../services/historyRetention';
import { handleIpc } from './guardedIpc';
import { drainAndFlush } from '../services/shutdown';
import { withCookieConsent } from '../services/cookieConsent';
import { app, BrowserWindow, clipboard, dialog, nativeTheme, shell } from 'electron';
import { existsSync, statSync } from 'fs';
import { dirname, join, parse } from 'path';
import { IPC_CHANNELS } from '../../shared/ipc';
import type { ExportPreferences } from '../../shared/exportPreferences';
import type { LocalSearchRequest, SearchRequest, SearchSettings } from '../../shared/search';
import type {
  AppEnvironment,
  AppSettings,
  CancelMetadataRequest,
  ChooseOutputPathRequest,
  ChooseOutputPathResult,
  CompactModeRequest,
  HistoryListRequest,
  HistoryBulkRequest,
  HistoryExportSettingsUpdateRequest,
  HistoryItemRequest,
  OpenPathRequest,
  QueueAddRequest,
  QueueAddPlaylistRequest,
  QueueBulkRequest,
  QueueExportSettingsUpdateRequest,
  QueueItemRequest,
  QueueMoveManyRequest,
  QueueMoveRequest,
  QueueReorderRequest,
  DownloadLogReadRequest,
  DownloadLogRequest,
  FetchMetadataRequest,
  FetchScrubPreviewFragmentRequest,
  IpcResult,
  RecordFetchHistoryRequest,
  SettingsUpdate,
  ThumbnailRequest,
  VideoCacheSummary,
  WindowAction
} from '../../shared/types';
import { detectCookieBrowsers } from '../services/browserDetector';
import { createResetPreferences, SettingsService } from '../services/settingsService';
import { ExportPreferencesService } from '../services/exportPreferencesService';
import { BinaryService } from '../services/binaryService';
import { VideoMetadataService } from '../services/videoMetadataService';
import { DownloadService } from '../services/downloadService';
import { HistoryService } from '../services/historyService';
import { QueueService } from '../services/queueService';
import { SearchService } from '../services/searchService';
import { getReleasePageUrl, UpdateService } from '../services/updateService';
import { requestContinueWithoutUpdate } from '../services/splashController';
import { createUniquePath, replaceExtension } from '../services/filename';
import { copyDownloadLog, latestMediaLog, readDownloadLogTail } from '../services/logService';
import { VideoMetadataCoordinator } from '../services/videoMetadataCoordinator';
import { CacheBudgetCoordinator } from '../services/cacheBudgetCoordinator';
import {
  copyThumbnailImage,
  downloadThumbnail,
  openThumbnailExternal
} from '../services/thumbnailService';
import { ScrubPreviewService } from '../services/scrubPreviewService';
import { fail, ok } from '../utils/ipcResult';
import { CompactWindowController } from '../windows/compactWindowController';
import { applyWindowMinimumHeight } from '../windows/windowHeight';
import {
  DesktopPreferences,
  allowQueueItem,
  confirmHistoryRemoval
} from '../services/desktopPreferences';
import { EngineUpdateService } from '../services/engineUpdateService';
import type { EngineUpdateAction } from '../../shared/engineUpdate';
import { checkBundledComponents } from '../services/componentUpdates';
import { expireLogs } from '../services/logRetention';
import { setLaunchAtStartup } from '../services/startupService';
import { downloadDirectory } from '../../shared/fileNaming';

function getOpenablePath(targetPath: string): string | null {
  if (existsSync(targetPath) && statSync(targetPath).isDirectory()) {
    return targetPath;
  }

  const parent = dirname(targetPath);
  return existsSync(parent) ? parent : null;
}

export type RegisteredServices = {
  settingsService: SettingsService;
  updateService: UpdateService;
  desktop: DesktopPreferences;
  engine: EngineUpdateService;
};

export function registerIpcHandlers(settingsService = new SettingsService()): RegisteredServices {
  const compactWindows = new WeakMap<BrowserWindow, CompactWindowController>();
  nativeTheme.themeSource = settingsService.get().theme ?? 'dark';
  const preferences = (): AppSettings => settingsService.get();
  const desktop = new DesktopPreferences(preferences);
  const exportPreferences = new ExportPreferencesService(
    join(app.getPath('userData'), 'export-preferences.json')
  );
  const cacheBudgetCoordinator = new CacheBudgetCoordinator(
    settingsService.get().cacheLimitMb * 1024 * 1024
  );
  const binaryService = new BinaryService();
  const engine = new EngineUpdateService(binaryService);
  const logsDirectory = join(app.getPath('userData'), 'logs');
  const metadataService = new VideoMetadataService(binaryService, logsDirectory);
  const metadataCoordinator = new VideoMetadataCoordinator(
    metadataService,
    () => settingsService.get(),
    logsDirectory,
    500,
    600,
    cacheBudgetCoordinator,
    (link) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed() && !win.webContents.getURL().endsWith('/splash.html'))
          win.webContents.send(IPC_CHANNELS.clipboard.link, link);
      }
    }
  );
  const scrubPreviewService = new ScrubPreviewService(cacheBudgetCoordinator);
  const downloadService = new DownloadService(binaryService);
  const historyService = new HistoryService(
    undefined,
    () =>
      settingsService.recovery ? Number.POSITIVE_INFINITY : settingsService.get().historyLimitItems,
    () => settingsService.get().historyVisibility,
    () => preferences().recordHistory !== false
  );
  const queueService = new QueueService(
    downloadService,
    historyService,
    undefined,
    metadataCoordinator,
    {
      getSettings: preferences,
      onProgress: (item, progress) => {
        if (progress.stage === 'completed') rememberOutput(progress.outputPath);
        desktop.report(item, progress);
      },
      onActivityChange: (count) => desktop.setActive(count)
    }
  );
  const searchService = new SearchService(
    binaryService,
    queueService,
    historyService,
    join(app.getPath('userData'), 'search.json'),
    () => preferences().maxRecentSearches ?? 10
  );
  const updateService = new UpdateService(settingsService, {
    allowDevelopmentChecks: true,
    isMediaBusy: () => downloadService.isActive() || queueService.hasActiveItem()
  });
  metadataCoordinator.startClipboardWatcher();
  const cleanup = (): void => {
    historyService.expire(preferences().historyRetentionDays ?? 0);
    void expireLogs(logsDirectory, preferences().logRetentionDays ?? 7);
  };

  cleanup();
  const timer = setInterval(cleanup, 3600000);
  timer.unref();
  app.once('before-quit', () => clearInterval(timer));
  if (!app.isPackaged && preferences().automaticUpdates) void updateService.checkOnLaunch();
  let quitting = false;
  let readyToQuit = false;
  const recentFiles = new Set<string>();
  const rememberOutput = (path: string | undefined): void => {
    if (!path) return;
    recentFiles.add(path);
    if (recentFiles.size > 100) recentFiles.delete(recentFiles.values().next().value!);
  };
  app.on('before-quit', (event) => {
    if (readyToQuit) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    void drainAndFlush(
      [
        () => queueService.stopAndWait(),
        () => metadataCoordinator.dispose(),
        () => downloadService.cancelAndWait(),
        () => engine.dispose(),
        () => searchService.dispose(),
        () => settingsWrite
      ],
      [
        () => queueService.dispose(),
        () => historyService.dispose(),
        () => exportPreferences.dispose(),
        () => settingsService.dispose()
      ]
    ).finally(() => {
      readyToQuit = true;
      app.quit();
    });
  });

  handleIpc(IPC_CHANNELS.app.environment, () => {
    const environment: AppEnvironment = {
      name: app.getName(),
      platform: process.platform,
      isPackaged: app.isPackaged,
      version: app.getVersion(),
      hardwareAccelerationAvailable: true
    };
    return ok(environment);
  });

  handleIpc(IPC_CHANNELS.search.online, (_event, request: SearchRequest) =>
    searchService.search(request)
  );
  handleIpc(IPC_CHANNELS.search.cancel, (_event, requestId: string) => {
    searchService.cancel(requestId);
    return ok(null);
  });
  handleIpc(IPC_CHANNELS.search.local, (_event, request: LocalSearchRequest) =>
    searchService.local(request)
  );
  handleIpc(IPC_CHANNELS.search.getSettings, () => {
    const search = searchService.getSettings();
    const preferred = preferences().defaultSearchPlatform;
    return ok(preferred && preferred !== 'last' ? { ...search, provider: preferred } : search);
  });
  let settingsWrite = Promise.resolve();
  const serializeSetting = <T>(update: SettingsUpdate, write: () => Promise<T>): Promise<T> => {
    // Consent can be withdrawn while an earlier save is blocked by disk I/O
    // or a confirmation dialog. Stop background work before joining the queue.
    if (update.autoPasteLinks !== undefined) metadataCoordinator.invalidateAutoPaste();
    if (update.clipboardPrefetchEnabled === false || update.cookiesBrowser != null) {
      metadataCoordinator.invalidateClipboardPrefetch();
    }
    const release = settingsService.restrictUntilSaved(update);
    const task = settingsWrite.then(write).finally(release);
    settingsWrite = task.then(
      () => undefined,
      () => undefined
    );
    return task;
  };
  handleIpc(IPC_CHANNELS.search.saveSettings, (_event, settings: SearchSettings) =>
    serializeSetting({}, async () =>
      settingsService.recovery
        ? fail('UNKNOWN', 'Settings are protected until recovery.')
        : searchService.saveSettings(settings)
    )
  );

  handleIpc(IPC_CHANNELS.settings.get, () => ok(settingsService.getCommitted()));
  handleIpc(IPC_CHANNELS.settings.getExportPreferences, async () => {
    await settingsWrite;
    return ok(exportPreferences.get());
  });
  handleIpc(IPC_CHANNELS.settings.saveExportPreferences, (_event, preferences: ExportPreferences) =>
    serializeSetting({}, async () => {
      try {
        await exportPreferences.save(preferences);
        return ok(null);
      } catch {
        return fail('UNKNOWN', 'Unable to save export preferences.');
      }
    })
  );

  const applySettings = async (
    update: SettingsUpdate,
    resetLibrary?: ExportPreferences
  ): Promise<IpcResult<AppSettings>> => {
    if (settingsService.recovery) return fail('UNKNOWN', 'Settings are protected until recovery.');
    const previous = settingsService.getCommitted();
    const remove = await confirmedHistoryRemoval(
      previous,
      update,
      () => historyService.get(),
      confirmHistoryRemoval
    );
    if (remove === null || quitting)
      return resetLibrary
        ? fail('UNKNOWN', 'Unable to reset preferences.')
        : ok(settingsService.getCommitted());
    const previousLibrary = resetLibrary ? exportPreferences.get() : undefined;
    if (resetLibrary) await exportPreferences.save(resetLibrary);
    const startupChanged =
      typeof update.launchAtStartup === 'boolean' &&
      update.launchAtStartup !== previous.launchAtStartup;
    let settings: AppSettings;
    let startupApplied = false;
    try {
      if (startupChanged) {
        await setLaunchAtStartup(!!update.launchAtStartup);
        startupApplied = true;
      }
      settings = await settingsService.update(update);
      if (settings.maxRecentSearches !== previous.maxRecentSearches) {
        const saved = await searchService.saveSettings(searchService.getSettings());
        if (!saved.ok) {
          await settingsService.update(previous);
          throw new Error(saved.error.message);
        }
      }
    } catch (error) {
      // Compensate both independent stores. Even a failed login registration
      // must not prevent restoration of the previous export library.
      const restored = await Promise.allSettled([
        previousLibrary && exportPreferences.save(previousLibrary),
        startupApplied && setLaunchAtStartup(!!previous.launchAtStartup)
      ]);
      if (restored.some((r) => r.status === 'rejected'))
        return fail(
          'UNKNOWN',
          'Preferences were only partially restored. Check export and startup settings.'
        );
      throw error;
    }
    if (remove.length) {
      const confirmed = new Set(remove);
      historyService.removeMany(
        historyService
          .get()
          .filter((entry) => confirmed.has(entry.id) && entry.status !== 'started')
          .map((entry) => entry.id)
      );
    }

    if (update.theme != null) nativeTheme.themeSource = settings.theme ?? 'dark';
    if (settings.logRetentionDays !== previous.logRetentionDays)
      void expireLogs(logsDirectory, settings.logRetentionDays ?? 7);
    if (update.simultaneousDownloads != null || update.removeCompletedItems != null)
      queueService.applySettings();
    if (
      update.closeToTray != null ||
      update.interfaceLanguage != null ||
      update.preventSleep != null ||
      update.taskbarProgress != null ||
      update.alwaysOnTop != null
    )
      desktop.apply();
    if (update.cacheLimitMb != null) {
      cacheBudgetCoordinator.setLimitBytes(settings.cacheLimitMb * 1024 * 1024);
    }
    if (update.historyVisibility != null) {
      historyService.refreshVisibility();
    }
    if (update.automaticUpdates === true && !previous.automaticUpdates) {
      void updateService.checkOnLaunch();
    }
    return ok(settings);
  };

  handleIpc(IPC_CHANNELS.settings.update, (_event, update: SettingsUpdate) =>
    serializeSetting(update, () => applySettings(update))
  );
  handleIpc(IPC_CHANNELS.settings.reset, () =>
    serializeSetting(
      { clipboardPrefetchEnabled: false, autoPasteLinks: false, cookiesBrowser: 'none' },
      async () => {
        try {
          const defaults = createResetPreferences(
            settingsService.getCommitted(),
            exportPreferences.get()
          );
          const updated = await applySettings(defaults.settings, defaults.exportPreferences);
          if (!updated.ok) return updated;
          return ok({ settings: updated.data, exportPreferences: exportPreferences.get() });
        } catch (error) {
          return fail(
            'UNKNOWN',
            error instanceof Error ? error.message : 'Unable to reset preferences.'
          );
        }
      }
    )
  );

  handleIpc(
    IPC_CHANNELS.settings.chooseOutputPath,
    async (_event, request: ChooseOutputPathRequest) => {
      const extension = request.outputFormat;
      const currentPath = request.currentPath?.trim();
      const defaultDirectory =
        request.defaultDirectory?.trim() ||
        downloadDirectory(settingsService.get()) ||
        app.getPath('downloads');
      if (request.directoryOnly) {
        const result = await dialog.showOpenDialog({
          defaultPath: currentPath ? dirname(currentPath) : defaultDirectory,
          properties: ['openDirectory', 'createDirectory']
        });
        const directory = result.filePaths[0];
        if (result.canceled || !directory) return ok(null);
        return ok({ directory, filePath: createUniquePath(directory, request.title, extension) });
      }
      const defaultPath = currentPath
        ? createUniquePath(parse(currentPath).dir, parse(currentPath).name, extension)
        : createUniquePath(defaultDirectory, request.title || 'video', extension);

      const result = await dialog.showSaveDialog({
        title: 'Choose download file',
        defaultPath,
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }]
      });

      if (result.canceled || !result.filePath) {
        return ok(null);
      }

      const data: ChooseOutputPathResult = {
        filePath: replaceExtension(result.filePath, extension),
        directory: dirname(result.filePath)
      };
      return ok(data);
    }
  );

  handleIpc(IPC_CHANNELS.clipboard.readText, async () =>
    ok(process.env.COSMO_SMOKE_TEST === '1' ? '' : await clipboard.readText())
  );

  handleIpc(IPC_CHANNELS.clipboard.writeText, async (_event, text: string) => {
    await clipboard.writeText(text);
    return ok(null);
  });

  handleIpc(IPC_CHANNELS.thumbnail.download, (_event, request: ThumbnailRequest) =>
    downloadThumbnail(request)
  );

  handleIpc(IPC_CHANNELS.thumbnail.copyImage, (_event, request: ThumbnailRequest) =>
    copyThumbnailImage(request)
  );

  handleIpc(IPC_CHANNELS.thumbnail.openExternal, (_event, request: ThumbnailRequest) =>
    openThumbnailExternal(request)
  );

  handleIpc(IPC_CHANNELS.shell.openPath, async (_event, request: OpenPathRequest) => {
    const owned =
      recentFiles.has(request.path) ||
      dirname(request.path) === logsDirectory ||
      historyService.get().some((item) => item.outputPath === request.path) ||
      queueService.getSnapshot().items.some((item) => item.outputPath === request.path);
    if (!owned) return fail('VALIDATION_ERROR', 'Unknown download path.');
    if (existsSync(request.path) && statSync(request.path).isFile()) {
      shell.showItemInFolder(request.path);
      return ok(null);
    }

    const openablePath = getOpenablePath(request.path);
    if (!openablePath) {
      return fail('NOT_FOUND', 'Path was not found.');
    }

    const error = await shell.openPath(openablePath);
    return error ? fail('PROCESS_FAILED', error) : ok(null);
  });

  handleIpc(IPC_CHANNELS.system.detectCookieBrowsers, () => ok(detectCookieBrowsers()));

  handleIpc(IPC_CHANNELS.video.fetchMetadata, (_event, request: FetchMetadataRequest) =>
    metadataCoordinator.fetch(request)
  );

  handleIpc(IPC_CHANNELS.video.cancelMetadata, (_event, request: CancelMetadataRequest) => {
    metadataCoordinator.cancel(request.requestId);
    return ok(null);
  });

  handleIpc(
    IPC_CHANNELS.video.fetchScrubPreviewFragment,
    (_event, request: FetchScrubPreviewFragmentRequest) =>
      scrubPreviewService.fetchScrubPreviewFragment(request)
  );

  const getCacheSummary = (): IpcResult<VideoCacheSummary> =>
    ok({
      sizeBytes:
        cacheBudgetCoordinator.getTotalSizeBytes() + metadataCoordinator.getHiddenOperationSize(),
      hasClearableEntries:
        cacheBudgetCoordinator.hasEntries() ||
        metadataCoordinator.hasClearableCacheEntries() ||
        scrubPreviewService.hasClearableEntries()
    });

  handleIpc(IPC_CHANNELS.video.getCacheSummary, () => getCacheSummary());

  handleIpc(IPC_CHANNELS.video.clearCache, () => {
    metadataCoordinator.clearCacheEntries();
    scrubPreviewService.clearCompleted();
    return getCacheSummary();
  });

  handleIpc(IPC_CHANNELS.logs.latest, async () =>
    ok(await latestMediaLog(logsDirectory, queueService.getSnapshot().items, historyService.get()))
  );

  handleIpc(IPC_CHANNELS.logs.read, (_event, request: DownloadLogReadRequest) =>
    readDownloadLogTail(logsDirectory, request)
  );

  handleIpc(IPC_CHANNELS.logs.copyAll, (_event, request: DownloadLogRequest) =>
    copyDownloadLog(logsDirectory, request, (text) => clipboard.writeText(text))
  );

  handleIpc(IPC_CHANNELS.queue.get, (event) => ok(queueService.attach(event.sender)));

  handleIpc(IPC_CHANNELS.queue.add, async (_event, request: QueueAddRequest) => {
    if (!(await allowQueueItem(preferences(), queueService.getSnapshot().items, request.metadata)))
      return fail('CANCELLED', 'Duplicate queue item skipped.');
    return queueService.add(request);
  });

  handleIpc(IPC_CHANNELS.queue.addPlaylist, (_event, request: QueueAddPlaylistRequest) =>
    queueService.addPlaylist(
      preferences().duplicateQueueItems !== 'ask'
        ? { ...request, includeDuplicates: preferences().duplicateQueueItems === 'allow' }
        : request
    )
  );

  handleIpc(IPC_CHANNELS.queue.start, (event) => queueService.start(event.sender));

  handleIpc(IPC_CHANNELS.queue.pause, () => queueService.pause());

  handleIpc(IPC_CHANNELS.queue.resume, (event) => queueService.resume(event.sender));

  handleIpc(IPC_CHANNELS.queue.cancelActive, (_event, expectedIds?: string[]) =>
    queueService.cancelActive(expectedIds)
  );

  handleIpc(IPC_CHANNELS.queue.skipActive, (_event, itemId?: string) =>
    queueService.skipActive(itemId)
  );

  handleIpc(IPC_CHANNELS.queue.remove, (_event, request: QueueItemRequest) =>
    queueService.remove(request.itemId)
  );

  handleIpc(IPC_CHANNELS.queue.removeMany, (_event, request: QueueBulkRequest) =>
    queueService.removeMany(request)
  );

  handleIpc(IPC_CHANNELS.queue.reorder, (_event, request: QueueReorderRequest) =>
    queueService.reorder(request)
  );

  handleIpc(IPC_CHANNELS.queue.move, (_event, request: QueueMoveRequest) =>
    queueService.move(request)
  );

  handleIpc(IPC_CHANNELS.queue.moveMany, (_event, request: QueueMoveManyRequest) =>
    queueService.moveMany(request)
  );

  handleIpc(
    IPC_CHANNELS.queue.updateExportSettings,
    (_event, request: QueueExportSettingsUpdateRequest) =>
      queueService.updateExportSettings(request)
  );

  handleIpc(IPC_CHANNELS.queue.retry, (_event, request: QueueItemRequest) =>
    queueService.retry(request.itemId)
  );

  handleIpc(IPC_CHANNELS.queue.clear, () => queueService.clear());

  handleIpc(IPC_CHANNELS.history.get, (_event, request: HistoryListRequest) =>
    ok(historyService.list(request))
  );

  handleIpc(IPC_CHANNELS.history.remove, (_event, request: HistoryItemRequest) => {
    historyService.remove(request.entryId);
    return ok(null);
  });

  handleIpc(IPC_CHANNELS.history.removeMany, (_event, request: HistoryBulkRequest) => {
    historyService.removeMany(request.entryIds);
    return ok(null);
  });

  handleIpc(IPC_CHANNELS.history.clear, () => {
    historyService.clear();
    return ok(null);
  });

  handleIpc(IPC_CHANNELS.history.recordFetch, (_event, request: RecordFetchHistoryRequest) => {
    if (!request.metadata.playlist) return ok(historyService.recordFetch(request));
    const settings = withCookieConsent(
      request.settings,
      preferences(),
      metadataCoordinator.playlistBrowser(request.metadata.requestId) ?? 'none'
    );
    return ok(historyService.recordFetch({ ...request, settings }));
  });

  handleIpc(
    IPC_CHANNELS.history.updateExportSettings,
    (_event, request: HistoryExportSettingsUpdateRequest) =>
      historyService.updateExportSettings(request.entryId, request.exportSettings)
  );

  handleIpc(IPC_CHANNELS.history.requeue, async (_event, request: HistoryItemRequest) => {
    const entry = historyService.find(request.entryId);
    if (!entry) {
      return fail('NOT_FOUND', 'History entry not found.');
    }

    if (entry.status === 'fetch_failed') {
      return fail('VALIDATION_ERROR', 'Failed fetch entries cannot be queued.');
    }

    if (!(await allowQueueItem(preferences(), queueService.getSnapshot().items, entry.metadata)))
      return fail('CANCELLED', 'Duplicate queue item skipped.');
    return queueService.addFromHistory(entry);
  });

  handleIpc(IPC_CHANNELS.history.getFileSize, async (_event, request: HistoryItemRequest) =>
    ok(await historyService.getFileSize(request.entryId))
  );

  handleIpc(IPC_CHANNELS.history.openOutput, (_event, request: HistoryItemRequest) => {
    return historyService.openOutput(request.entryId)
      ? ok(null)
      : fail('NOT_FOUND', 'Downloaded file was not found.');
  });

  handleIpc(IPC_CHANNELS.history.openMedia, async (_event, request: HistoryItemRequest) => {
    return (await historyService.openMedia(request.entryId))
      ? ok(null)
      : fail('NOT_FOUND', 'Downloaded file was not found.');
  });

  handleIpc(IPC_CHANNELS.history.openFolder, async (_event, request: HistoryItemRequest) => {
    return (await historyService.openFolder(request.entryId))
      ? ok(null)
      : fail('NOT_FOUND', 'Downloaded file was not found.');
  });

  handleIpc(IPC_CHANNELS.history.copySource, async (_event, request: HistoryItemRequest) => {
    return (await historyService.copySource(request.entryId))
      ? ok(null)
      : fail('NOT_FOUND', 'Source URL was not found.');
  });

  handleIpc(IPC_CHANNELS.updates.getState, () => ok(updateService.getState()));

  handleIpc(IPC_CHANNELS.updates.checkNow, () => updateService.checkNow());
  handleIpc(IPC_CHANNELS.updates.checkEngine, async (_event, action: EngineUpdateAction) => {
    const settings = preferences();
    if (action === 'automatic' && !settings.automaticUpdates)
      return fail('CANCELLED', 'Automatic checks are disabled.');
    const install =
      action === 'install' || (action === 'automatic' && settings.autoUpdateEngine === true);
    const [state, components] = await Promise.all([
      engine.check(install),
      action === 'install' ? undefined : checkBundledComponents()
    ]);
    return ok({ ...state, components });
  });

  handleIpc(IPC_CHANNELS.updates.download, () => updateService.download());

  handleIpc(IPC_CHANNELS.updates.install, () => updateService.install());

  handleIpc(IPC_CHANNELS.updates.continueWithoutUpdate, () => {
    requestContinueWithoutUpdate();
    return ok(null);
  });

  handleIpc(IPC_CHANNELS.updates.openReleasePage, async (_event, version: string) => {
    if (typeof version !== 'string' || version.length === 0) {
      return fail('VALIDATION_ERROR', 'A version string is required.');
    }
    await shell.openExternal(getReleasePageUrl(version));
    return ok(null);
  });

  handleIpc(IPC_CHANNELS.window.action, (event, action: WindowAction) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window == null) {
      return fail('NOT_FOUND', 'Window not found.');
    }

    if (action === 'minimize') {
      window.minimize();
    } else if (action === 'toggleMaximize') {
      if (compactWindows.get(window)?.enabled) return ok(null);
      if (window.isMaximized()) {
        window.unmaximize();
      } else {
        window.maximize();
      }
    } else {
      window.close();
    }

    return ok(null);
  });

  handleIpc(IPC_CHANNELS.window.setAlwaysOnTop, (event, enabled: boolean) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window == null) {
      return fail('NOT_FOUND', 'Window not found.');
    }

    window.setAlwaysOnTop(enabled);
    return ok(null);
  });

  handleIpc(IPC_CHANNELS.window.setMinimumHeight, (event, height: number) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window == null) {
      return fail('NOT_FOUND', 'Window not found.');
    }

    if (compactWindows.get(window)?.enabled) return ok(false);
    return ok(applyWindowMinimumHeight(window, height));
  });

  handleIpc(IPC_CHANNELS.window.setCompactMode, (event, request: CompactModeRequest) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window == null) return fail('NOT_FOUND', 'Window not found.');
    if (
      !request ||
      typeof request.enabled !== 'boolean' ||
      (request.enabled &&
        (typeof request.contentHeight !== 'number' ||
          !Number.isFinite(request.contentHeight) ||
          request.contentHeight <= 0))
    ) {
      return fail('VALIDATION_ERROR', 'Compact mode requires a positive content height.');
    }

    let controller = compactWindows.get(window);
    if (!controller) {
      controller = new CompactWindowController(window);
      compactWindows.set(window, controller);
    }
    controller.setCompactMode(request);
    return ok(null);
  });

  return { settingsService, updateService, desktop, engine };
}
