import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron';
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
  DownloadStartRequest,
  FetchMetadataRequest,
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
import { createUniquePath } from '../services/filename';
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
import { DesktopPreferences, allowQueueItem } from '../services/desktopPreferences';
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
  desktop?: DesktopPreferences;
  engine?: EngineUpdateService;
};

export function registerIpcHandlers({
  fitWindowToMinimumHeight = false,
  enablePreferences = false,
  enableHistoryVisibility = false,
  enablePlaylists = false
} = {}): RegisteredServices {
  const compactWindows = new WeakMap<BrowserWindow, CompactWindowController>();
  const settingsService = new SettingsService();
  if (enablePreferences) nativeTheme.themeSource = settingsService.get().theme ?? 'dark';
  const preferences = (): AppSettings => settingsService.get();
  const desktop = enablePreferences ? new DesktopPreferences(preferences) : undefined;
  const exportPreferences = new ExportPreferencesService(
    join(app.getPath('userData'), 'export-preferences.json')
  );
  const cacheBudgetCoordinator = new CacheBudgetCoordinator(
    settingsService.get().cacheLimitMb * 1024 * 1024
  );
  const binaryService = new BinaryService();
  const engine = enablePreferences ? new EngineUpdateService(binaryService) : undefined;
  const logsDirectory = join(app.getPath('userData'), 'logs');
  const metadataService = new VideoMetadataService(binaryService, logsDirectory, enablePlaylists);
  const metadataCoordinator = new VideoMetadataCoordinator(
    metadataService,
    () => settingsService.get(),
    logsDirectory,
    500,
    600,
    cacheBudgetCoordinator,
    enablePreferences
      ? (link) => {
          for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed() && win.webContents.getURL().includes('v2.html'))
              win.webContents.send(IPC_CHANNELS.clipboard.link, link);
          }
        }
      : undefined
  );
  const scrubPreviewService = new ScrubPreviewService(cacheBudgetCoordinator);
  const downloadService = new DownloadService(binaryService, enablePreferences);
  const historyService = new HistoryService(
    undefined,
    () => settingsService.get().historyLimitItems,
    enableHistoryVisibility ? () => settingsService.get().historyVisibility : undefined,
    () => !enablePreferences || preferences().recordHistory !== false
  );
  const queueService = new QueueService(
    downloadService,
    historyService,
    undefined,
    metadataCoordinator,
    desktop
      ? {
          getSettings: preferences,
          onProgress: (item, progress) => desktop.report(item, progress),
          onActivityChange: (count) => desktop.setActive(count)
        }
      : undefined
  );
  const searchService = new SearchService(
    binaryService,
    queueService,
    historyService,
    join(app.getPath('userData'), 'search.json'),
    enablePreferences ? () => preferences().maxRecentSearches ?? 10 : undefined
  );
  const updateService = new UpdateService(settingsService, {
    allowDevelopmentChecks: enablePreferences,
    isMediaBusy: () => downloadService.isActive() || queueService.hasActiveItem()
  });
  metadataCoordinator.startClipboardWatcher();
  const cleanup = (): void => {
    historyService.expire(preferences().historyRetentionDays ?? 0);
    void expireLogs(logsDirectory, preferences().logRetentionDays ?? 7);
  };
  if (enablePreferences) {
    cleanup();
    const timer = setInterval(cleanup, 3600000);
    timer.unref();
    app.once('before-quit', () => clearInterval(timer));
    if (!app.isPackaged && preferences().automaticUpdates) void updateService.checkOnLaunch();
  }
  let isFlushingOnQuit = false;
  app.on('before-quit', (event) => {
    if (isFlushingOnQuit) {
      return;
    }

    isFlushingOnQuit = true;
    event.preventDefault();
    metadataCoordinator.dispose();
    void Promise.allSettled([
      queueService.dispose(),
      exportPreferences.dispose(),
      searchService.dispose(),
      historyService.dispose(),
      settingsService.dispose()
    ]).finally(() => {
      app.quit();
    });
  });

  ipcMain.handle(IPC_CHANNELS.app.environment, () => {
    const environment: AppEnvironment = {
      name: app.getName(),
      platform: process.platform,
      isPackaged: app.isPackaged,
      version: app.getVersion(),
      hardwareAccelerationAvailable: true
    };
    return ok(environment);
  });

  ipcMain.handle(IPC_CHANNELS.search.online, (_event, request: SearchRequest) =>
    searchService.search(request)
  );
  ipcMain.handle(IPC_CHANNELS.search.cancel, (_event, requestId: string) => {
    searchService.cancel(requestId);
    return ok(null);
  });
  ipcMain.handle(IPC_CHANNELS.search.local, (_event, request: LocalSearchRequest) =>
    searchService.local(request)
  );
  ipcMain.handle(IPC_CHANNELS.search.getSettings, () => {
    const search = searchService.getSettings();
    const preferred = preferences().defaultSearchPlatform;
    return ok(
      enablePreferences && preferred && preferred !== 'last'
        ? { ...search, provider: preferred }
        : search
    );
  });
  ipcMain.handle(IPC_CHANNELS.search.saveSettings, (_event, settings: SearchSettings) =>
    searchService.saveSettings(settings)
  );

  ipcMain.handle(IPC_CHANNELS.settings.get, () => ok(settingsService.get()));
  ipcMain.handle(IPC_CHANNELS.settings.getExportPreferences, () => ok(exportPreferences.get()));
  ipcMain.handle(
    IPC_CHANNELS.settings.saveExportPreferences,
    async (_event, preferences: ExportPreferences) => {
      try {
        await exportPreferences.save(preferences);
        return ok(null);
      } catch {
        return fail('UNKNOWN', 'Unable to save export preferences.');
      }
    }
  );

  const applySettings = async (update: SettingsUpdate): Promise<IpcResult<AppSettings>> => {
    const previous = preferences();
    if (
      enablePreferences &&
      typeof update.launchAtStartup === 'boolean' &&
      update.launchAtStartup !== previous.launchAtStartup
    ) {
      try {
        await setLaunchAtStartup(update.launchAtStartup);
      } catch (error) {
        return fail(
          'UNKNOWN',
          error instanceof Error ? error.message : 'Could not change launch at startup.'
        );
      }
    }
    const settings = await settingsService.update(update);
    if (enablePreferences) {
      if (update.theme != null) nativeTheme.themeSource = settings.theme ?? 'dark';
      if (update.historyRetentionDays != null || update.logRetentionDays != null) cleanup();
      if (update.maxRecentSearches != null)
        await searchService.saveSettings(searchService.getSettings());
      if (update.simultaneousDownloads != null || update.removeCompletedItems != null)
        queueService.applySettings();
      if (
        update.closeToTray != null ||
        update.interfaceLanguage != null ||
        update.preventSleep != null ||
        update.taskbarProgress != null ||
        update.alwaysOnTop != null
      )
        desktop?.apply();
    }
    if (update.cacheLimitMb != null) {
      cacheBudgetCoordinator.setLimitBytes(settings.cacheLimitMb * 1024 * 1024);
    }
    if (update.historyLimitItems != null) {
      historyService.enforceLimit();
    }
    if (enableHistoryVisibility && update.historyVisibility != null) {
      historyService.refreshVisibility();
    }
    if (update.automaticUpdates === true && !previous.automaticUpdates) {
      void updateService.checkOnLaunch();
    }
    return ok(settings);
  };

  ipcMain.handle(IPC_CHANNELS.settings.update, (_event, update: SettingsUpdate) =>
    applySettings(update)
  );
  ipcMain.handle(IPC_CHANNELS.settings.reset, async () => {
    if (!enablePreferences) return fail('VALIDATION_ERROR', 'Preferences are unavailable.');
    try {
      const defaults = createResetPreferences(preferences(), exportPreferences.get());
      const updated = await applySettings(defaults.settings);
      if (!updated.ok) return updated;
      await exportPreferences.save(defaults.exportPreferences);
      return ok({ settings: updated.data, exportPreferences: exportPreferences.get() });
    } catch (error) {
      return fail(
        'UNKNOWN',
        error instanceof Error ? error.message : 'Unable to reset preferences.'
      );
    }
  });

  ipcMain.handle(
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
        filePath: result.filePath,
        directory: dirname(result.filePath)
      };
      return ok(data);
    }
  );

  ipcMain.handle(IPC_CHANNELS.clipboard.readText, () => ok(clipboard.readText()));

  ipcMain.handle(IPC_CHANNELS.clipboard.writeText, (_event, text: string) => {
    clipboard.writeText(text);
    return ok(null);
  });

  ipcMain.handle(IPC_CHANNELS.thumbnail.download, (_event, request: ThumbnailRequest) =>
    downloadThumbnail(request)
  );

  ipcMain.handle(IPC_CHANNELS.thumbnail.copyImage, (_event, request: ThumbnailRequest) =>
    copyThumbnailImage(request)
  );

  ipcMain.handle(IPC_CHANNELS.thumbnail.openExternal, (_event, request: ThumbnailRequest) =>
    openThumbnailExternal(request)
  );

  ipcMain.handle(IPC_CHANNELS.shell.openPath, async (_event, request: OpenPathRequest) => {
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

  ipcMain.handle(IPC_CHANNELS.system.detectCookieBrowsers, () => ok(detectCookieBrowsers()));

  ipcMain.handle(IPC_CHANNELS.video.fetchMetadata, (_event, request: FetchMetadataRequest) =>
    metadataCoordinator.fetch(request)
  );

  ipcMain.handle(IPC_CHANNELS.video.cancelMetadata, (_event, request: CancelMetadataRequest) => {
    metadataCoordinator.cancel(request.requestId);
    return ok(null);
  });

  ipcMain.handle(IPC_CHANNELS.video.fetchScrubPreviewFragment, (_event, request) =>
    scrubPreviewService.fetchScrubPreviewFragment(request)
  );

  const getCacheSummary = (): IpcResult<VideoCacheSummary> =>
    ok({
      sizeBytes:
        metadataCoordinator.getClearableCacheSizeBytes() +
        scrubPreviewService.getRetainedSizeBytes(),
      hasClearableEntries:
        metadataCoordinator.hasClearableCacheEntries() || scrubPreviewService.hasClearableEntries()
    });

  ipcMain.handle(IPC_CHANNELS.video.getCacheSummary, () => getCacheSummary());

  ipcMain.handle(IPC_CHANNELS.video.clearCache, () => {
    metadataCoordinator.clearCacheEntries();
    scrubPreviewService.clearCompleted();
    return getCacheSummary();
  });

  ipcMain.handle(IPC_CHANNELS.download.start, (event, request: DownloadStartRequest) =>
    downloadService.start(event.sender, request)
  );

  ipcMain.handle(IPC_CHANNELS.download.cancel, () => downloadService.cancel());

  ipcMain.handle(IPC_CHANNELS.logs.latest, async () =>
    ok(await latestMediaLog(logsDirectory, queueService.getSnapshot().items, historyService.get()))
  );

  ipcMain.handle(IPC_CHANNELS.logs.read, (_event, request: DownloadLogReadRequest) =>
    readDownloadLogTail(logsDirectory, request)
  );

  ipcMain.handle(IPC_CHANNELS.logs.copyAll, (_event, request: DownloadLogRequest) =>
    copyDownloadLog(logsDirectory, request, (text) => clipboard.writeText(text))
  );

  ipcMain.handle(IPC_CHANNELS.queue.get, () => ok(queueService.getSnapshot()));

  ipcMain.handle(IPC_CHANNELS.queue.add, async (_event, request: QueueAddRequest) => {
    if (
      enablePreferences &&
      !(await allowQueueItem(preferences(), queueService.getSnapshot().items, request.metadata))
    )
      return fail('CANCELLED', 'Duplicate queue item skipped.');
    return queueService.add(request);
  });

  ipcMain.handle(IPC_CHANNELS.queue.addPlaylist, (_event, request: QueueAddPlaylistRequest) =>
    queueService.addPlaylist(
      enablePreferences && preferences().duplicateQueueItems !== 'ask'
        ? { ...request, includeDuplicates: preferences().duplicateQueueItems === 'allow' }
        : request
    )
  );

  ipcMain.handle(IPC_CHANNELS.queue.start, (event) => queueService.start(event.sender));

  ipcMain.handle(IPC_CHANNELS.queue.pause, () => queueService.pause());

  ipcMain.handle(IPC_CHANNELS.queue.resume, (event) => queueService.resume(event.sender));

  ipcMain.handle(IPC_CHANNELS.queue.cancelActive, (_event, expectedIds?: string[]) =>
    queueService.cancelActive(expectedIds)
  );

  ipcMain.handle(IPC_CHANNELS.queue.skipActive, (_event, itemId?: string) =>
    queueService.skipActive(itemId)
  );

  ipcMain.handle(IPC_CHANNELS.queue.remove, (_event, request: QueueItemRequest) =>
    queueService.remove(request.itemId)
  );

  ipcMain.handle(IPC_CHANNELS.queue.removeMany, (_event, request: QueueBulkRequest) =>
    queueService.removeMany(request)
  );

  ipcMain.handle(IPC_CHANNELS.queue.reorder, (_event, request: QueueReorderRequest) =>
    queueService.reorder(request)
  );

  ipcMain.handle(IPC_CHANNELS.queue.move, (_event, request: QueueMoveRequest) =>
    queueService.move(request)
  );

  ipcMain.handle(IPC_CHANNELS.queue.moveMany, (_event, request: QueueMoveManyRequest) =>
    queueService.moveMany(request)
  );

  ipcMain.handle(
    IPC_CHANNELS.queue.updateExportSettings,
    (_event, request: QueueExportSettingsUpdateRequest) =>
      queueService.updateExportSettings(request)
  );

  ipcMain.handle(IPC_CHANNELS.queue.retry, (_event, request: QueueItemRequest) =>
    queueService.retry(request.itemId)
  );

  ipcMain.handle(IPC_CHANNELS.queue.clear, () => queueService.clear());

  ipcMain.handle(IPC_CHANNELS.history.get, (_event, request: HistoryListRequest) =>
    ok(historyService.list(request))
  );

  ipcMain.handle(IPC_CHANNELS.history.remove, (_event, request: HistoryItemRequest) => {
    historyService.remove(request.entryId);
    return ok(null);
  });

  ipcMain.handle(IPC_CHANNELS.history.removeMany, (_event, request: HistoryBulkRequest) => {
    historyService.removeMany(request.entryIds);
    return ok(null);
  });

  ipcMain.handle(IPC_CHANNELS.history.clear, () => {
    historyService.clear();
    return ok(null);
  });

  ipcMain.handle(IPC_CHANNELS.history.recordFetch, (_event, request: RecordFetchHistoryRequest) =>
    ok(historyService.recordFetch(request))
  );

  ipcMain.handle(
    IPC_CHANNELS.history.updateExportSettings,
    (_event, request: HistoryExportSettingsUpdateRequest) =>
      historyService.updateExportSettings(request.entryId, request.exportSettings)
  );

  ipcMain.handle(IPC_CHANNELS.history.requeue, async (_event, request: HistoryItemRequest) => {
    const entry = historyService.find(request.entryId);
    if (!entry) {
      return fail('NOT_FOUND', 'History entry not found.');
    }

    if (entry.status === 'fetch_failed') {
      return fail('VALIDATION_ERROR', 'Failed fetch entries cannot be queued.');
    }

    if (
      enablePreferences &&
      !(await allowQueueItem(preferences(), queueService.getSnapshot().items, entry.metadata))
    )
      return fail('CANCELLED', 'Duplicate queue item skipped.');
    return queueService.addFromHistory(entry);
  });

  ipcMain.handle(IPC_CHANNELS.history.startDownload, (event, request: HistoryItemRequest) =>
    historyService.startDownload(event.sender, downloadService, request.entryId)
  );

  ipcMain.handle(IPC_CHANNELS.history.getFileSize, async (_event, request: HistoryItemRequest) =>
    ok(await historyService.getFileSize(request.entryId))
  );

  ipcMain.handle(IPC_CHANNELS.history.openOutput, (_event, request: HistoryItemRequest) => {
    return historyService.openOutput(request.entryId)
      ? ok(null)
      : fail('NOT_FOUND', 'Downloaded file was not found.');
  });

  ipcMain.handle(IPC_CHANNELS.history.openMedia, async (_event, request: HistoryItemRequest) => {
    return (await historyService.openMedia(request.entryId))
      ? ok(null)
      : fail('NOT_FOUND', 'Downloaded file was not found.');
  });

  ipcMain.handle(IPC_CHANNELS.history.openFolder, async (_event, request: HistoryItemRequest) => {
    return (await historyService.openFolder(request.entryId))
      ? ok(null)
      : fail('NOT_FOUND', 'Downloaded file was not found.');
  });

  ipcMain.handle(IPC_CHANNELS.history.copySource, (_event, request: HistoryItemRequest) => {
    return historyService.copySource(request.entryId)
      ? ok(null)
      : fail('NOT_FOUND', 'Source URL was not found.');
  });

  ipcMain.handle(IPC_CHANNELS.updates.getState, () => ok(updateService.getState()));

  ipcMain.handle(IPC_CHANNELS.updates.checkNow, () => updateService.checkNow());
  ipcMain.handle(IPC_CHANNELS.updates.checkEngine, async (_event, action: EngineUpdateAction) => {
    if (!engine) return fail('UPDATE_UNAVAILABLE', 'Downloader updates unavailable.');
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

  ipcMain.handle(IPC_CHANNELS.updates.download, () => updateService.download());

  ipcMain.handle(IPC_CHANNELS.updates.install, () => updateService.install());

  ipcMain.handle(IPC_CHANNELS.updates.continueWithoutUpdate, () => {
    requestContinueWithoutUpdate();
    return ok(null);
  });

  ipcMain.handle(IPC_CHANNELS.updates.openReleasePage, async (_event, version: string) => {
    if (typeof version !== 'string' || version.length === 0) {
      return fail('VALIDATION_ERROR', 'A version string is required.');
    }
    await shell.openExternal(getReleasePageUrl(version));
    return ok(null);
  });

  ipcMain.handle(IPC_CHANNELS.window.action, (event, action: WindowAction) => {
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

  ipcMain.handle(IPC_CHANNELS.window.setAlwaysOnTop, (event, enabled: boolean) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window == null) {
      return fail('NOT_FOUND', 'Window not found.');
    }

    window.setAlwaysOnTop(enabled);
    return ok(null);
  });

  ipcMain.handle(IPC_CHANNELS.window.setMinimumHeight, (event, height: number) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window == null) {
      return fail('NOT_FOUND', 'Window not found.');
    }

    if (compactWindows.get(window)?.enabled) return ok(false);
    return ok(applyWindowMinimumHeight(window, height, fitWindowToMinimumHeight));
  });

  ipcMain.handle(IPC_CHANNELS.window.setCompactMode, (event, request: CompactModeRequest) => {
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
