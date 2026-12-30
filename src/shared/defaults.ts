import { OUTPUT_FORMATS, VIDEO_CODECS, AUDIO_CODECS } from './formatOptions';
import type {
  AppSettings,
  ExportSettings,
  HistoryVisibility,
  PreferencesSectionsExpanded
} from './types';

export const DEFAULT_HISTORY_VISIBILITY: HistoryVisibility = {
  downloaded: true,
  fetched: true,
  failed: true,
  cancelled: true
};

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  outputFormat: 'mp4',
  resolution: 'auto',
  videoBitrate: 'auto',
  audioBitrate: 'auto',
  frameRate: 'auto',
  trimStartSeconds: 0,
  trimEndSeconds: undefined,
  videoCodec: 'auto',
  audioCodec: 'auto',
  savePath: undefined
};

function isRecord(value: unknown): value is Partial<ExportSettings> {
  return typeof value === 'object' && value != null && !Array.isArray(value);
}

export function mergeExportSettings(value: unknown): ExportSettings {
  if (!isRecord(value)) {
    return { ...DEFAULT_EXPORT_SETTINGS };
  }

  const positive = (v: unknown): number | 'auto' =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 'auto';
  // Older previews stored 0–0 for clips shorter than one whole second.
  const emptyRange = (value.trimStartSeconds ?? 0) === 0 && value.trimEndSeconds === 0;
  return {
    outputFormat:
      OUTPUT_FORMATS.find((x) => x === value.outputFormat) ?? DEFAULT_EXPORT_SETTINGS.outputFormat,
    videoCodec: VIDEO_CODECS.find((x) => x === value.videoCodec) ?? 'auto',
    audioCodec: AUDIO_CODECS.find((x) => x === value.audioCodec) ?? 'auto',
    resolution: positive(value.resolution),
    frameRate: positive(value.frameRate),
    audioBitrate: positive(value.audioBitrate),
    videoBitrate: positive(value.videoBitrate),
    trimStartSeconds:
      typeof value.trimStartSeconds === 'number' && Number.isFinite(value.trimStartSeconds)
        ? Math.max(0, Math.round(value.trimStartSeconds))
        : DEFAULT_EXPORT_SETTINGS.trimStartSeconds,
    trimEndSeconds:
      !emptyRange &&
      typeof value.trimEndSeconds === 'number' &&
      Number.isFinite(value.trimEndSeconds)
        ? Math.max(0, Math.round(value.trimEndSeconds))
        : undefined,
    savePath:
      typeof value.savePath === 'string' && value.savePath.trim().length > 0
        ? value.savePath
        : undefined
  };
}

export function createDefaultPreferencesSectionsExpanded(): Required<PreferencesSectionsExpanded> {
  return {
    general: true,
    appearance: true,
    downloads: true,
    queue: true,
    notifications: true,
    search: true,
    history: true,
    updates: true,
    advanced: true,
    metadata: true
  };
}

export function createDefaultSettings(downloadsPath: string): AppSettings {
  return {
    launchAtStartup: false,
    startMinimized: false,
    closeToTray: false,
    ambientLightIntensity: 35,
    windowTransparency: 15,
    reduceMotion: 'system',
    fileNameTemplate: '{title}',
    rememberLastDownloadLocation: true,
    defaultExportPreset: 'last',
    speedLimitMbps: 0,
    simultaneousDownloads: 1,
    retryFailedDownloads: 3,
    preventSleep: true,
    removeCompletedItems: true,
    duplicateQueueItems: 'ask',
    newItemsPosition: 'bottom',
    desktopNotifications: true,
    notifyWhen: { completed: true, failed: true, cancelled: false },
    taskbarProgress: true,
    defaultSearchPlatform: 'last',
    rememberRecentSearches: true,
    maxRecentSearches: 10,
    autoPasteLinks: false,
    recordHistory: true,
    historyRetentionDays: 0,
    autoUpdateEngine: true,
    gpuVideoEncoding: 'auto',
    preferredVideoCodec: 'auto',
    logRetentionDays: 7,
    hardwareAcceleration: true,
    automaticUpdates: true,
    lastAutomaticUpdateCheckAt: undefined,
    lastNotifiedAppVersion: undefined,
    createFolderPerDownload: false,
    defaultDownloadLocation: downloadsPath,
    lastDownloadDirectory: downloadsPath,
    interfaceLanguage: 'en_US',
    theme: 'dark',
    cookiesBrowser: 'none',
    alwaysOnTop: false,
    compactMode: false,
    ambientLightEnabled: true,
    lastMediaTab: 'history',
    clipboardPrefetchEnabled: false,
    cacheLimitMb: 50,
    historyLimitItems: 500,
    historyVisibility: { ...DEFAULT_HISTORY_VISIBILITY },
    preferencesSectionsExpanded: createDefaultPreferencesSectionsExpanded()
  };
}
