import { app } from 'electron';
import { join } from 'path';
import {
  createDefaultSettings,
  createDefaultPreferencesSectionsExpanded,
  DEFAULT_HISTORY_VISIBILITY
} from '../../shared/defaults';
import { exportOptions, type ExportPreferences } from '../../shared/exportPreferences';
import type { AppSettings, ResetPreferencesResult, SettingsUpdate } from '../../shared/types';
import { BufferedJsonFile, loadJsonFileState } from '../utils/jsonFileState';

const SETTINGS_FILE = 'settings.json';

export function createResetPreferences(
  current: AppSettings,
  library: ExportPreferences
): ResetPreferencesResult {
  return {
    settings: {
      ...createDefaultSettings(current.defaultDownloadLocation),
      lastAutomaticUpdateCheckAt: current.lastAutomaticUpdateCheckAt,
      lastNotifiedAppVersion: current.lastNotifiedAppVersion,
      // Reset must not shorten retention or silently discard existing records.
      historyLimitItems: current.historyLimitItems,
      historyRetentionDays: current.historyRetentionDays,
      logRetentionDays: current.logRetentionDays,
      lastMediaTab: current.lastMediaTab,
      compactMode: current.compactMode,
      alwaysOnTop: current.alwaysOnTop
    },
    exportPreferences: { lastUsed: exportOptions(null), presets: library.presets }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null && !Array.isArray(value);
}

function normalizeCacheLimitMb(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(500, Math.max(1, Math.round(value)));
}

function normalizeHistoryLimitItems(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(5000, Math.max(1, Math.round(value)));
}

function mergeBooleanSettings<K extends string>(
  defaults: Record<K, boolean>,
  saved: unknown
): Record<K, boolean> {
  if (!isRecord(saved)) {
    return defaults;
  }

  const result = { ...defaults };
  for (const key of Object.keys(defaults) as K[]) {
    const value = saved[key];
    if (typeof value === 'boolean') result[key] = value;
  }
  return result;
}

export function mergeSettings(defaults: AppSettings, saved: unknown): AppSettings {
  if (!isRecord(saved)) {
    return defaults;
  }

  const input = saved;
  function flag(key: keyof AppSettings): boolean {
    return typeof input[key] === 'boolean' ? input[key] : defaults[key] === true;
  }
  function number(key: keyof AppSettings, min: number, max: number, scale = 1): number {
    const value = input[key];
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value * scale) / scale))
      : Number(defaults[key]);
  }
  function choice<K extends keyof AppSettings>(key: K, options: AppSettings[K][]): AppSettings[K] {
    return options.find((v) => input[key] === v) ?? defaults[key];
  }

  return {
    launchAtStartup: flag('launchAtStartup'),
    startMinimized: flag('startMinimized'),
    closeToTray: flag('closeToTray'),
    ambientLightIntensity: number('ambientLightIntensity', 0, 100),
    windowTransparency: number('windowTransparency', 0, 50),
    reduceMotion: choice('reduceMotion', ['system', 'on', 'off']),
    fileNameTemplate:
      typeof saved.fileNameTemplate === 'string' && saved.fileNameTemplate.trim()
        ? saved.fileNameTemplate.trim().slice(0, 240)
        : defaults.fileNameTemplate,
    rememberLastDownloadLocation: flag('rememberLastDownloadLocation'),
    defaultExportPreset:
      typeof saved.defaultExportPreset === 'string' && saved.defaultExportPreset.trim()
        ? saved.defaultExportPreset.slice(0, 200)
        : defaults.defaultExportPreset,
    speedLimitMbps: number('speedLimitMbps', 0, 10000, 10),
    simultaneousDownloads: number('simultaneousDownloads', 1, 5),
    retryFailedDownloads: number('retryFailedDownloads', 0, 5),
    preventSleep: flag('preventSleep'),
    removeCompletedItems: flag('removeCompletedItems'),
    duplicateQueueItems: choice('duplicateQueueItems', ['ask', 'allow', 'skip']),
    newItemsPosition: choice('newItemsPosition', ['top', 'bottom']),
    desktopNotifications: flag('desktopNotifications'),
    notifyWhen: mergeBooleanSettings(
      defaults.notifyWhen ?? { completed: true, failed: true, cancelled: false },
      saved.notifyWhen
    ),
    taskbarProgress: flag('taskbarProgress'),
    defaultSearchPlatform: choice('defaultSearchPlatform', [
      'last',
      'youtube',
      'youtubeMusic',
      'soundcloud'
    ]),
    rememberRecentSearches: flag('rememberRecentSearches'),
    maxRecentSearches: number('maxRecentSearches', 1, 100),
    autoPasteLinks: flag('autoPasteLinks'),
    recordHistory: flag('recordHistory'),
    historyRetentionDays: choice('historyRetentionDays', [0, 7, 30, 90]),
    autoUpdateEngine: flag('autoUpdateEngine'),
    gpuVideoEncoding: choice('gpuVideoEncoding', [
      'auto',
      'cpu',
      'nvenc',
      'qsv',
      'amf',
      'videotoolbox',
      'vaapi'
    ]),
    preferredVideoCodec: choice('preferredVideoCodec', ['auto', 'av1', 'h264', 'h265', 'vp9']),
    logRetentionDays: choice('logRetentionDays', [0, 1, 7, 30, 90]),
    hardwareAcceleration:
      typeof saved.hardwareAcceleration === 'boolean'
        ? saved.hardwareAcceleration
        : defaults.hardwareAcceleration,
    automaticUpdates:
      typeof saved.automaticUpdates === 'boolean'
        ? saved.automaticUpdates
        : defaults.automaticUpdates,
    lastAutomaticUpdateCheckAt:
      typeof saved.lastAutomaticUpdateCheckAt === 'string' &&
      saved.lastAutomaticUpdateCheckAt.length > 0
        ? saved.lastAutomaticUpdateCheckAt
        : defaults.lastAutomaticUpdateCheckAt,
    lastNotifiedAppVersion:
      typeof saved.lastNotifiedAppVersion === 'string' && saved.lastNotifiedAppVersion.length > 0
        ? saved.lastNotifiedAppVersion
        : defaults.lastNotifiedAppVersion,
    createFolderPerDownload:
      typeof saved.createFolderPerDownload === 'boolean'
        ? saved.createFolderPerDownload
        : defaults.createFolderPerDownload,
    defaultDownloadLocation:
      typeof saved.defaultDownloadLocation === 'string' && saved.defaultDownloadLocation.length > 0
        ? saved.defaultDownloadLocation
        : defaults.defaultDownloadLocation,
    lastDownloadDirectory:
      typeof saved.lastDownloadDirectory === 'string' && saved.lastDownloadDirectory.length > 0
        ? saved.lastDownloadDirectory
        : defaults.lastDownloadDirectory,
    interfaceLanguage: choice('interfaceLanguage', ['en_US', 'tr_TR', 'zh_CN']),
    theme:
      saved.theme === 'light' || saved.theme === 'dark' || saved.theme === 'system'
        ? saved.theme
        : defaults.theme,
    cookiesBrowser: choice('cookiesBrowser', [
      'none',
      'chrome',
      'chromium',
      'edge',
      'firefox',
      'brave',
      'opera',
      'vivaldi',
      'safari',
      'whale'
    ]),
    alwaysOnTop: typeof saved.alwaysOnTop === 'boolean' ? saved.alwaysOnTop : defaults.alwaysOnTop,
    compactMode: typeof saved.compactMode === 'boolean' ? saved.compactMode : defaults.compactMode,
    ambientLightEnabled:
      typeof saved.ambientLightEnabled === 'boolean'
        ? saved.ambientLightEnabled
        : defaults.ambientLightEnabled,
    lastMediaTab:
      saved.lastMediaTab === 'history' || saved.lastMediaTab === 'queue'
        ? saved.lastMediaTab
        : defaults.lastMediaTab,
    clipboardPrefetchEnabled:
      typeof saved.clipboardPrefetchEnabled === 'boolean'
        ? saved.clipboardPrefetchEnabled
        : defaults.clipboardPrefetchEnabled,
    cacheLimitMb: normalizeCacheLimitMb(saved.cacheLimitMb, defaults.cacheLimitMb),
    historyLimitItems: normalizeHistoryLimitItems(
      saved.historyLimitItems,
      defaults.historyLimitItems
    ),
    historyVisibility: mergeBooleanSettings(
      defaults.historyVisibility ?? DEFAULT_HISTORY_VISIBILITY,
      saved.historyVisibility
    ),
    preferencesSectionsExpanded: mergeBooleanSettings(
      { ...createDefaultPreferencesSectionsExpanded(), ...defaults.preferencesSectionsExpanded },
      saved.preferencesSectionsExpanded
    )
  };
}

function getSettingsPath(userDataPath: string): string {
  return join(userDataPath, SETTINGS_FILE);
}

function loadSettingsStateFromFile(
  filePath: string,
  downloadsPath: string
): ReturnType<typeof loadJsonFileState<AppSettings>> {
  const defaults = createDefaultSettings(downloadsPath);
  return loadJsonFileState(filePath, {
    createFallback: () => defaults,
    deserialize: (saved) => mergeSettings(defaults, saved)
  });
}

function loadSettingsState(
  userDataPath: string,
  downloadsPath: string
): ReturnType<typeof loadJsonFileState<AppSettings>> {
  return loadSettingsStateFromFile(getSettingsPath(userDataPath), downloadsPath);
}

export class SettingsService {
  private settings: AppSettings | null = null;
  private readonly persistence: BufferedJsonFile<AppSettings>;

  constructor(private readonly filePath: string = getSettingsPath(app.getPath('userData'))) {
    this.persistence = new BufferedJsonFile(this.filePath, {
      getValue: () => this.get(),
      delayMs: 0
    });
  }

  get(): AppSettings {
    if (this.settings == null) {
      const loaded = loadSettingsStateFromFile(this.filePath, app.getPath('downloads'));
      this.settings = loaded.value;
      if (loaded.needsRewrite || loaded.wasMissing) {
        this.persistence.flushInBackground();
      }
    }

    return this.settings;
  }

  async update(update: SettingsUpdate): Promise<AppSettings> {
    const previous = this.get();
    const next = mergeSettings(previous, { ...previous, ...update });
    this.settings = next;
    try {
      await this.persistence.flushNow();
      return this.get();
    } catch (error) {
      if (this.settings === next) this.settings = previous;
      throw error;
    }
  }

  async dispose(): Promise<void> {
    await this.persistence.flushPendingOnDispose();
  }
}

export function readStartupHardwareAcceleration(): boolean {
  try {
    return loadSettingsState(app.getPath('userData'), app.getPath('downloads')).value
      .hardwareAcceleration;
  } catch {
    return true;
  }
}

export function readStartupAlwaysOnTop(): boolean {
  try {
    return loadSettingsState(app.getPath('userData'), app.getPath('downloads')).value.alwaysOnTop;
  } catch {
    return false;
  }
}
