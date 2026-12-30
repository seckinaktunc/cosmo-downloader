import { app } from 'electron';
import { dirname, join } from 'path';
import { constants, readFileSync, readdirSync } from 'fs';
import { copyFile } from 'fs/promises';
import {
  createDefaultSettings,
  createDefaultPreferencesSectionsExpanded,
  DEFAULT_HISTORY_VISIBILITY
} from '../../shared/defaults';
import { exportOptions, type ExportPreferences } from '../../shared/exportPreferences';
import type { AppSettings, ResetPreferencesResult, SettingsUpdate } from '../../shared/types';
import {
  BufferedJsonFile,
  createCorruptBackupPath,
  replaceFile,
  toPrettyJson
} from '../utils/jsonFileState';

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
      maxRecentSearches: current.maxRecentSearches,
      removeCompletedItems: current.removeCompletedItems,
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

type RecoveryReason = 'missing' | 'denied' | 'invalid';

function hasProfileData(file: string): boolean {
  const directory = dirname(file);
  try {
    const names = readdirSync(directory);
    if (
      names.some(
        (name) =>
          ['history.json', 'queue.json', 'search.json', 'export-preferences.json'].includes(name) ||
          name.startsWith('settings.json.corrupt-')
      )
    )
      return true;
    return (
      names.includes('logs') &&
      readdirSync(join(directory, 'logs')).some((name) => name.endsWith('.log'))
    );
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

function safeDefaults(defaults: AppSettings): AppSettings {
  // Settings protect other independent files. A fallback must never opt users
  // into recording, network activity, or automatic removal of existing data.
  return {
    ...defaults,
    historyLimitItems: 5000,
    historyRetentionDays: 0,
    logRetentionDays: 0,
    removeCompletedItems: false,
    recordHistory: false,
    rememberRecentSearches: false,
    maxRecentSearches: 100,
    automaticUpdates: false,
    autoUpdateEngine: false,
    desktopNotifications: false
  };
}

function validPolicy(value: unknown, defaults: AppSettings): value is Record<string, unknown> {
  if (
    !isRecord(value) ||
    !Object.entries(value).some(([key, item]) => {
      if (!Object.hasOwn(defaults, key)) return false;
      const expected = defaults[key as keyof AppSettings];
      if (expected === undefined) return typeof item === 'string';
      return isRecord(expected) ? isRecord(item) : typeof expected === typeof item;
    })
  )
    return false;
  const recent = value.maxRecentSearches;
  if (
    recent !== undefined &&
    (typeof recent !== 'number' || !Number.isInteger(recent) || recent < 1 || recent > 100)
  )
    return false;
  const limit = value.historyLimitItems;
  return (
    (limit === undefined ||
      (typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= 5000)) &&
    (value.historyRetentionDays === undefined ||
      [0, 7, 30, 90].some((n) => n === value.historyRetentionDays)) &&
    (value.logRetentionDays === undefined ||
      [0, 1, 7, 30, 90].some((n) => n === value.logRetentionDays)) &&
    [
      'recordHistory',
      'removeCompletedItems',
      'rememberRecentSearches',
      'automaticUpdates',
      'autoUpdateEngine'
    ].every((key) => value[key] === undefined || typeof value[key] === 'boolean')
  );
}

function readProfile(file: string): {
  settings: AppSettings;
  recovery?: RecoveryReason;
  fresh?: boolean;
} {
  const defaults = createDefaultSettings(app.getPath('downloads'));
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    if (missing && !hasProfileData(file)) return { settings: defaults, fresh: true };
    return { settings: safeDefaults(defaults), recovery: missing ? 'missing' : 'denied' };
  }
  try {
    const saved: unknown = JSON.parse(raw);
    if (validPolicy(saved, defaults)) {
      const settings = mergeSettings(defaults, saved);
      // Older settings can omit retention fields. Keep their existing data
      // when migrating instead of applying a shorter first-run limit.
      if (
        [
          'historyLimitItems',
          'logRetentionDays',
          'removeCompletedItems',
          'maxRecentSearches',
          'recordHistory',
          'rememberRecentSearches',
          'automaticUpdates',
          'autoUpdateEngine'
        ].some((key) => saved[key] === undefined) &&
        hasProfileData(file)
      ) {
        if (saved.recordHistory === undefined) settings.recordHistory = false;
        if (saved.rememberRecentSearches === undefined) settings.rememberRecentSearches = false;
        if (saved.automaticUpdates === undefined) settings.automaticUpdates = false;
        if (saved.autoUpdateEngine === undefined) settings.autoUpdateEngine = false;
        if (saved.historyLimitItems === undefined) settings.historyLimitItems = 5000;
        if (saved.logRetentionDays === undefined) settings.logRetentionDays = 0;
        if (saved.removeCompletedItems === undefined) settings.removeCompletedItems = false;
        if (saved.maxRecentSearches === undefined) settings.maxRecentSearches = 100;
      }
      return { settings };
    }
  } catch {
    // Keep the original in place. Only an explicit restore may replace it.
  }
  return { settings: safeDefaults(defaults), recovery: 'invalid' };
}

export class SettingsService {
  private settings: AppSettings | null = null;
  private staged?: AppSettings;
  private writes = Promise.resolve();
  private readonly pendingConsent = new Set<SettingsUpdate>();
  private readonly persistence: BufferedJsonFile<AppSettings>;

  constructor(private readonly filePath: string = getSettingsPath(app.getPath('userData'))) {
    this.persistence = new BufferedJsonFile(this.filePath, {
      getValue: () => this.staged ?? this.getCommitted(),
      delayMs: 0
    });
  }

  private recoveryReason?: RecoveryReason;

  get recovery(): RecoveryReason | undefined {
    this.getCommitted();
    return this.recoveryReason;
  }

  getCommitted(): AppSettings {
    if (!this.settings) {
      const loaded = readProfile(this.filePath);
      this.settings = loaded.settings;
      this.recoveryReason = loaded.recovery;
      if (loaded.fresh) this.persistence.flushInBackground();
    }
    return this.settings;
  }

  retryRecovery(): void {
    if (!this.recovery) return;
    this.settings = null;
    this.getCommitted();
  }

  async restoreSafeDefaults(): Promise<void> {
    // Recheck access and avoid replacing a file restored outside the app.
    this.retryRecovery();
    if (!this.recoveryReason) return;
    if (this.recoveryReason === 'denied') throw Error('Settings are still inaccessible.');
    if (this.recoveryReason === 'invalid') {
      await copyFile(
        this.filePath,
        createCorruptBackupPath(this.filePath, new Date()),
        constants.COPYFILE_EXCL
      );
    }
    // A failed recovery must not turn into an implicit overwrite on shutdown.
    await replaceFile(this.filePath, toPrettyJson(this.getCommitted()));
    this.recoveryReason = undefined;
  }

  // Apply restrictions as soon as an IPC request arrives, even if it must
  // wait behind a native confirmation. New grants require a successful save.
  restrictUntilSaved(update: SettingsUpdate): () => void {
    const { autoPasteLinks, clipboardPrefetchEnabled, cookiesBrowser } = update;
    if (autoPasteLinks !== false && clipboardPrefetchEnabled !== false && cookiesBrowser == null)
      return () => undefined;
    const restriction = { autoPasteLinks, clipboardPrefetchEnabled, cookiesBrowser };
    this.pendingConsent.add(restriction);
    return () => {
      this.pendingConsent.delete(restriction);
    };
  }

  get(): AppSettings {
    const saved = this.getCommitted();
    if (!this.pendingConsent.size) return saved;
    const effective = { ...saved };
    for (const update of this.pendingConsent) {
      if (update.autoPasteLinks === false) effective.autoPasteLinks = false;
      if (update.clipboardPrefetchEnabled === false) effective.clipboardPrefetchEnabled = false;
      if (update.cookiesBrowser != null && update.cookiesBrowser !== saved.cookiesBrowser) {
        effective.cookiesBrowser = 'none';
        effective.clipboardPrefetchEnabled = false;
      }
    }
    return effective;
  }

  update(update: SettingsUpdate): Promise<AppSettings> {
    const release = this.restrictUntilSaved(update);
    // Startup bookkeeping can overlap renderer updates. Publish only the
    // revision written to disk, and build later updates on that revision.
    const write = this.writes.then(async () => {
      try {
        const previous = this.getCommitted();
        if (this.recoveryReason) throw Error('Settings are protected until recovery.');
        const next = mergeSettings(previous, { ...previous, ...update });
        this.staged = next;
        await this.persistence.flushNow();
        this.settings = next;
        return next;
      } finally {
        this.staged = undefined;
        release();
      }
    });
    this.writes = write.then(
      () => undefined,
      () => undefined
    );
    return write;
  }

  async dispose(): Promise<void> {
    await this.writes;
    await this.persistence.flushPendingOnDispose();
  }
}

export function readStartupHardwareAcceleration(): boolean {
  try {
    return readProfile(getSettingsPath(app.getPath('userData'))).settings.hardwareAcceleration;
  } catch {
    return true;
  }
}
