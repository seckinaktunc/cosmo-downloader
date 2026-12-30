import type { ExportSettings } from '../shared/types';
import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc';
import type { ExportPreferences } from '../shared/exportPreferences';
import type {
  LocalSearchRequest,
  LocalSearchResults,
  SearchPage,
  SearchRequest,
  SearchSettings
} from '../shared/search';
import type {
  AppEnvironment,
  AppSettings,
  ResetPreferencesResult,
  CancelMetadataRequest,
  FetchMetadataResponse,
  ChooseOutputPathRequest,
  ChooseOutputPathResult,
  CompactModeRequest,
  CookieBrowserOption,
  DownloadLogAppend,
  DownloadLogRequest,
  DownloadLogReadRequest,
  DownloadLogReadResult,
  MediaLogSource,
  HistoryChangedEvent,
  HistoryExportSettingsUpdateRequest,
  HistoryListRequest,
  HistoryListResult,
  DownloadHistoryEntry,
  DownloadProgress,
  DownloadStartRequest,
  FetchMetadataRequest,
  FetchScrubPreviewFragmentRequest,
  FetchScrubPreviewFragmentResult,
  HistoryBulkRequest,
  HistoryItemRequest,
  IpcResult,
  MetadataFetchLifecycleEvent,
  OpenPathRequest,
  QueueAddRequest,
  QueueAddPlaylistRequest,
  QueueAddPlaylistResult,
  QueueBulkRequest,
  QueueExportSettingsUpdateRequest,
  QueueItemRequest,
  QueueMoveManyRequest,
  QueueMoveRequest,
  QueueProgressEvent,
  QueueReorderRequest,
  QueueSnapshot,
  RecordFetchHistoryRequest,
  SettingsUpdate,
  SplashEvent,
  ThumbnailRequest,
  VideoCacheSummary,
  UpdateState,
  WindowAction
} from '../shared/types';

if (process.argv.includes('--cosmo-smoke-check'))
  ipcRenderer.send('cosmo:smoke-sandbox', process.sandboxed, process.contextIsolated);

type Unsubscribe = () => void;

export type CosmoApi = {
  search: {
    online: (request: SearchRequest) => Promise<IpcResult<SearchPage>>;
    cancel: (requestId: string) => Promise<IpcResult<null>>;
    local: (request: LocalSearchRequest) => Promise<IpcResult<LocalSearchResults>>;
    getSettings: () => Promise<IpcResult<SearchSettings>>;
    saveSettings: (settings: SearchSettings) => Promise<IpcResult<null>>;
  };
  app: {
    getEnvironment: () => Promise<IpcResult<AppEnvironment>>;
  };
  settings: {
    get: () => Promise<IpcResult<AppSettings>>;
    getExportPreferences: () => Promise<IpcResult<ExportPreferences>>;
    saveExportPreferences: (preferences: ExportPreferences) => Promise<IpcResult<null>>;
    update: (update: SettingsUpdate) => Promise<IpcResult<AppSettings>>;
    reset: () => Promise<IpcResult<ResetPreferencesResult>>;
    chooseOutputPath: (
      request: ChooseOutputPathRequest
    ) => Promise<IpcResult<ChooseOutputPathResult | null>>;
  };
  clipboard: {
    onLink: (listener: (url: string) => void) => () => void;
    readText: () => Promise<IpcResult<string>>;
    writeText: (text: string) => Promise<IpcResult<null>>;
  };
  thumbnail: {
    download: (request: ThumbnailRequest) => Promise<IpcResult<string | null>>;
    copyImage: (request: ThumbnailRequest) => Promise<IpcResult<null>>;
    openExternal: (request: ThumbnailRequest) => Promise<IpcResult<null>>;
  };
  shell: {
    openPath: (request: OpenPathRequest) => Promise<IpcResult<null>>;
  };
  system: {
    detectCookieBrowsers: () => Promise<IpcResult<CookieBrowserOption[]>>;
  };
  video: {
    fetchMetadata: (request: FetchMetadataRequest) => Promise<FetchMetadataResponse>;
    cancelMetadata: (request: CancelMetadataRequest) => Promise<IpcResult<null>>;
    fetchScrubPreviewFragment: (
      request: FetchScrubPreviewFragmentRequest
    ) => Promise<IpcResult<FetchScrubPreviewFragmentResult>>;
    getCacheSummary: () => Promise<IpcResult<VideoCacheSummary>>;
    clearCache: () => Promise<IpcResult<VideoCacheSummary>>;
    onFetchLifecycle: (listener: (event: MetadataFetchLifecycleEvent) => void) => Unsubscribe;
  };
  download: {
    start: (request: DownloadStartRequest) => Promise<IpcResult<DownloadProgress>>;
    cancel: () => Promise<IpcResult<null>>;
    onProgress: (listener: (progress: DownloadProgress) => void) => Unsubscribe;
  };
  logs: {
    latest: () => Promise<IpcResult<MediaLogSource | null>>;
    read: (request: DownloadLogReadRequest) => Promise<IpcResult<DownloadLogReadResult>>;
    copyAll: (request: DownloadLogRequest) => Promise<IpcResult<null>>;
    onAppend: (listener: (append: DownloadLogAppend) => void) => Unsubscribe;
    onReset: (listener: (logPath: string) => void) => Unsubscribe;
  };
  queue: {
    get: () => Promise<IpcResult<QueueSnapshot>>;
    add: (request: QueueAddRequest) => Promise<IpcResult<QueueSnapshot>>;
    addPlaylist: (request: QueueAddPlaylistRequest) => Promise<IpcResult<QueueAddPlaylistResult>>;
    start: () => Promise<IpcResult<QueueSnapshot>>;
    pause: () => Promise<IpcResult<QueueSnapshot>>;
    resume: () => Promise<IpcResult<QueueSnapshot>>;
    cancelActive: (expectedIds?: string[]) => Promise<IpcResult<QueueSnapshot>>;
    skipActive: (itemId?: string) => Promise<IpcResult<QueueSnapshot>>;
    remove: (request: QueueItemRequest) => Promise<IpcResult<QueueSnapshot>>;
    removeMany: (request: QueueBulkRequest) => Promise<IpcResult<QueueSnapshot>>;
    reorder: (request: QueueReorderRequest) => Promise<IpcResult<QueueSnapshot>>;
    move: (request: QueueMoveRequest) => Promise<IpcResult<QueueSnapshot>>;
    moveMany: (request: QueueMoveManyRequest) => Promise<IpcResult<QueueSnapshot>>;
    updateExportSettings: (
      request: QueueExportSettingsUpdateRequest
    ) => Promise<IpcResult<ExportSettings>>;
    retry: (request: QueueItemRequest) => Promise<IpcResult<QueueSnapshot>>;
    clear: () => Promise<IpcResult<QueueSnapshot>>;
    onSnapshot: (listener: (snapshot: QueueSnapshot) => void) => Unsubscribe;
    onProgress: (listener: (event: QueueProgressEvent) => void) => Unsubscribe;
  };
  history: {
    get: (request: HistoryListRequest) => Promise<IpcResult<HistoryListResult>>;
    remove: (request: HistoryItemRequest) => Promise<IpcResult<null>>;
    removeMany: (request: HistoryBulkRequest) => Promise<IpcResult<null>>;
    clear: () => Promise<IpcResult<null>>;
    recordFetch: (request: RecordFetchHistoryRequest) => Promise<IpcResult<DownloadHistoryEntry>>;
    updateExportSettings: (
      request: HistoryExportSettingsUpdateRequest
    ) => Promise<IpcResult<DownloadHistoryEntry>>;
    requeue: (request: HistoryItemRequest) => Promise<IpcResult<QueueSnapshot>>;
    startDownload: (request: HistoryItemRequest) => Promise<IpcResult<DownloadProgress>>;
    getFileSize: (request: HistoryItemRequest) => Promise<IpcResult<number | null>>;
    openOutput: (request: HistoryItemRequest) => Promise<IpcResult<null>>;
    openMedia: (request: HistoryItemRequest) => Promise<IpcResult<null>>;
    openFolder: (request: HistoryItemRequest) => Promise<IpcResult<null>>;
    copySource: (request: HistoryItemRequest) => Promise<IpcResult<null>>;
    onChanged: (listener: (event: HistoryChangedEvent) => void) => Unsubscribe;
  };
  updates: {
    checkEngine: (
      action: import('../shared/engineUpdate').EngineUpdateAction
    ) => Promise<IpcResult<import('../shared/engineUpdate').EngineUpdateState>>;
    getState: () => Promise<IpcResult<UpdateState>>;
    checkNow: () => Promise<IpcResult<UpdateState>>;
    download: () => Promise<IpcResult<UpdateState>>;
    install: () => Promise<IpcResult<UpdateState>>;
    onState: (listener: (state: UpdateState) => void) => Unsubscribe;
    onSplashEvent: (listener: (event: SplashEvent) => void) => Unsubscribe;
    continueWithoutUpdate: () => Promise<IpcResult<null>>;
    openReleasePage: (version: string) => Promise<IpcResult<null>>;
  };
  window: {
    minimize: () => Promise<IpcResult<null>>;
    toggleMaximize: () => Promise<IpcResult<null>>;
    close: () => Promise<IpcResult<null>>;
    onTitleBarMouseDown: (listener: () => void) => Unsubscribe;
    setAlwaysOnTop: (enabled: boolean) => Promise<IpcResult<null>>;
    setCompactMode: (request: CompactModeRequest) => Promise<IpcResult<null>>;
    setMinimumHeight: (height: number) => Promise<IpcResult<boolean>>;
  };
};

function invoke<T>(channel: string, payload?: unknown): Promise<IpcResult<T>> {
  return ipcRenderer.invoke(channel, payload) as Promise<IpcResult<T>>;
}

function subscribe<T>(channel: string, listener: (payload: T) => void): Unsubscribe {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T): void => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

function windowAction(action: WindowAction): Promise<IpcResult<null>> {
  return invoke<null>(IPC_CHANNELS.window.action, action);
}

const api: CosmoApi = {
  search: {
    online: (request) => invoke(IPC_CHANNELS.search.online, request),
    cancel: (requestId) => invoke(IPC_CHANNELS.search.cancel, requestId),
    local: (request) => invoke(IPC_CHANNELS.search.local, request),
    getSettings: () => invoke(IPC_CHANNELS.search.getSettings),
    saveSettings: (settings) => invoke(IPC_CHANNELS.search.saveSettings, settings)
  },
  app: {
    getEnvironment: () => invoke<AppEnvironment>(IPC_CHANNELS.app.environment)
  },
  settings: {
    get: () => invoke<AppSettings>(IPC_CHANNELS.settings.get),
    getExportPreferences: () => invoke(IPC_CHANNELS.settings.getExportPreferences),
    saveExportPreferences: (preferences) =>
      invoke(IPC_CHANNELS.settings.saveExportPreferences, preferences),
    update: (update) => invoke<AppSettings>(IPC_CHANNELS.settings.update, update),
    reset: () => invoke<ResetPreferencesResult>(IPC_CHANNELS.settings.reset),
    chooseOutputPath: (request) =>
      invoke<ChooseOutputPathResult | null>(IPC_CHANNELS.settings.chooseOutputPath, request)
  },
  clipboard: {
    onLink: (listener) => subscribe<string>(IPC_CHANNELS.clipboard.link, listener),
    readText: () => invoke<string>(IPC_CHANNELS.clipboard.readText),
    writeText: (text) => invoke<null>(IPC_CHANNELS.clipboard.writeText, text)
  },
  thumbnail: {
    download: (request) => invoke<string | null>(IPC_CHANNELS.thumbnail.download, request),
    copyImage: (request) => invoke<null>(IPC_CHANNELS.thumbnail.copyImage, request),
    openExternal: (request) => invoke<null>(IPC_CHANNELS.thumbnail.openExternal, request)
  },
  shell: {
    openPath: (request) => invoke<null>(IPC_CHANNELS.shell.openPath, request)
  },
  system: {
    detectCookieBrowsers: () =>
      invoke<CookieBrowserOption[]>(IPC_CHANNELS.system.detectCookieBrowsers)
  },
  video: {
    fetchMetadata: (request) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.video.fetchMetadata,
        request
      ) as Promise<FetchMetadataResponse>,
    cancelMetadata: (request) => invoke<null>(IPC_CHANNELS.video.cancelMetadata, request),
    fetchScrubPreviewFragment: (request) =>
      invoke<FetchScrubPreviewFragmentResult>(
        IPC_CHANNELS.video.fetchScrubPreviewFragment,
        request
      ),
    getCacheSummary: () => invoke<VideoCacheSummary>(IPC_CHANNELS.video.getCacheSummary),
    clearCache: () => invoke<VideoCacheSummary>(IPC_CHANNELS.video.clearCache),
    onFetchLifecycle: (listener) =>
      subscribe<MetadataFetchLifecycleEvent>(IPC_CHANNELS.video.fetchLifecycle, listener)
  },
  download: {
    start: (request) => invoke<DownloadProgress>(IPC_CHANNELS.download.start, request),
    cancel: () => invoke<null>(IPC_CHANNELS.download.cancel),
    onProgress: (listener) => subscribe<DownloadProgress>(IPC_CHANNELS.download.progress, listener)
  },
  logs: {
    latest: () => invoke<MediaLogSource | null>(IPC_CHANNELS.logs.latest),
    read: (request) => invoke<DownloadLogReadResult>(IPC_CHANNELS.logs.read, request),
    copyAll: (request) => invoke<null>(IPC_CHANNELS.logs.copyAll, request),
    onAppend: (listener) => subscribe<DownloadLogAppend>(IPC_CHANNELS.logs.append, listener),
    onReset: (listener) => subscribe<string>(IPC_CHANNELS.logs.reset, listener)
  },
  queue: {
    get: () => invoke<QueueSnapshot>(IPC_CHANNELS.queue.get),
    add: (request) => invoke<QueueSnapshot>(IPC_CHANNELS.queue.add, request),
    addPlaylist: (request) =>
      invoke<QueueAddPlaylistResult>(IPC_CHANNELS.queue.addPlaylist, request),
    start: () => invoke<QueueSnapshot>(IPC_CHANNELS.queue.start),
    pause: () => invoke<QueueSnapshot>(IPC_CHANNELS.queue.pause),
    resume: () => invoke<QueueSnapshot>(IPC_CHANNELS.queue.resume),
    cancelActive: (expectedIds) =>
      invoke<QueueSnapshot>(IPC_CHANNELS.queue.cancelActive, expectedIds),
    skipActive: (itemId) => invoke<QueueSnapshot>(IPC_CHANNELS.queue.skipActive, itemId),
    remove: (request) => invoke<QueueSnapshot>(IPC_CHANNELS.queue.remove, request),
    removeMany: (request) => invoke<QueueSnapshot>(IPC_CHANNELS.queue.removeMany, request),
    reorder: (request) => invoke<QueueSnapshot>(IPC_CHANNELS.queue.reorder, request),
    move: (request) => invoke<QueueSnapshot>(IPC_CHANNELS.queue.move, request),
    moveMany: (request) => invoke<QueueSnapshot>(IPC_CHANNELS.queue.moveMany, request),
    updateExportSettings: (request) =>
      invoke<ExportSettings>(IPC_CHANNELS.queue.updateExportSettings, request),
    retry: (request) => invoke<QueueSnapshot>(IPC_CHANNELS.queue.retry, request),
    clear: () => invoke<QueueSnapshot>(IPC_CHANNELS.queue.clear),
    onSnapshot: (listener) => subscribe<QueueSnapshot>(IPC_CHANNELS.queue.snapshot, listener),
    onProgress: (listener) => subscribe<QueueProgressEvent>(IPC_CHANNELS.queue.progress, listener)
  },
  history: {
    get: (request) => invoke<HistoryListResult>(IPC_CHANNELS.history.get, request),
    remove: (request) => invoke<null>(IPC_CHANNELS.history.remove, request),
    removeMany: (request) => invoke<null>(IPC_CHANNELS.history.removeMany, request),
    clear: () => invoke<null>(IPC_CHANNELS.history.clear),
    recordFetch: (request) =>
      invoke<DownloadHistoryEntry>(IPC_CHANNELS.history.recordFetch, request),
    updateExportSettings: (request) =>
      invoke<DownloadHistoryEntry>(IPC_CHANNELS.history.updateExportSettings, request),
    requeue: (request) => invoke<QueueSnapshot>(IPC_CHANNELS.history.requeue, request),
    startDownload: (request) =>
      invoke<DownloadProgress>(IPC_CHANNELS.history.startDownload, request),
    getFileSize: (request) => invoke<number | null>(IPC_CHANNELS.history.getFileSize, request),
    openOutput: (request) => invoke<null>(IPC_CHANNELS.history.openOutput, request),
    openMedia: (request) => invoke<null>(IPC_CHANNELS.history.openMedia, request),
    openFolder: (request) => invoke<null>(IPC_CHANNELS.history.openFolder, request),
    copySource: (request) => invoke<null>(IPC_CHANNELS.history.copySource, request),
    onChanged: (listener) => subscribe<HistoryChangedEvent>(IPC_CHANNELS.history.changed, listener)
  },
  updates: {
    checkEngine: (action) =>
      invoke<import('../shared/engineUpdate').EngineUpdateState>(
        IPC_CHANNELS.updates.checkEngine,
        action
      ),
    getState: () => invoke<UpdateState>(IPC_CHANNELS.updates.getState),
    checkNow: () => invoke<UpdateState>(IPC_CHANNELS.updates.checkNow),
    download: () => invoke<UpdateState>(IPC_CHANNELS.updates.download),
    install: () => invoke<UpdateState>(IPC_CHANNELS.updates.install),
    onState: (listener) => subscribe<UpdateState>(IPC_CHANNELS.updates.state, listener),
    onSplashEvent: (listener) => subscribe<SplashEvent>(IPC_CHANNELS.updates.splashEvent, listener),
    continueWithoutUpdate: () => invoke<null>(IPC_CHANNELS.updates.continueWithoutUpdate),
    openReleasePage: (version) => invoke<null>(IPC_CHANNELS.updates.openReleasePage, version)
  },
  window: {
    minimize: () => windowAction('minimize'),
    toggleMaximize: () => windowAction('toggleMaximize'),
    close: () => windowAction('close'),
    onTitleBarMouseDown: (listener) =>
      subscribe<void>(IPC_CHANNELS.window.titleBarMouseDown, listener),
    setAlwaysOnTop: (enabled) => invoke<null>(IPC_CHANNELS.window.setAlwaysOnTop, enabled),
    setCompactMode: (request) => invoke<null>(IPC_CHANNELS.window.setCompactMode, request),
    setMinimumHeight: (height) => invoke<boolean>(IPC_CHANNELS.window.setMinimumHeight, height)
  }
};

// The splash only needs localized update status and its two actions. The main process
// independently authorizes calls from the registered top-level document of each window.
if (process.contextIsolated && process.isMainFrame) {
  const splashApi = {
    settings: { get: api.settings.get },
    updates: {
      getState: api.updates.getState,
      onState: api.updates.onState,
      onSplashEvent: api.updates.onSplashEvent,
      continueWithoutUpdate: api.updates.continueWithoutUpdate,
      openReleasePage: api.updates.openReleasePage
    }
  };
  contextBridge.exposeInMainWorld(
    'cosmo',
    process.argv.includes('--cosmo-splash') ? splashApi : api
  );
}
