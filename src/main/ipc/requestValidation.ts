import { extname, isAbsolute } from 'node:path';
import { createDefaultSettings } from '../../shared/defaults';
import { AUDIO_CODECS, OUTPUT_FORMATS, VIDEO_CODECS } from '../../shared/formatOptions';
import { IPC_CHANNELS as channels } from '../../shared/ipc';
import { isSearchProvider, isSearchQuery, MAX_QUERY_LENGTH } from '../../shared/search';
import { validateUrl } from '../../shared/url';
import { isWebLink } from './rendererAccess';

type Check = (input: unknown) => boolean;
type Fields = Record<string, unknown>;
const record = (v: unknown): v is Fields =>
  v !== null && typeof v === 'object' && Object.prototype.toString.call(v) === '[object Object]';
const text = (v: unknown): v is string => typeof v === 'string' && !v.includes('\0');
const id = (v: unknown): v is string => text(v) && v.length <= 256 && /^[\w-]+$/.test(v);
const flag = (v: unknown): boolean => typeof v === 'boolean';
const index = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const height = (v: unknown): boolean => positive(v) && v <= 32768;
const none = (v: unknown): boolean => v === undefined;
const optional =
  (check: Check): Check =>
  (v) =>
    none(v) || check(v);
const oneOf =
  (choices: readonly unknown[]): Check =>
  (v) =>
    choices.includes(v);
const list =
  (check: Check): Check =>
  (v) =>
    Array.isArray(v) && v.length <= 100_000 && v.every(check);
const fields = (rules: Record<string, Check>): Check => {
  const pairs = Object.entries(rules);
  return (v) => record(v) && pairs.every(([key, check]) => check(v[key]));
};

function absolutePath(value: unknown): value is string {
  if (!text(value) || !isAbsolute(value) || value.split(/[\\/]/).includes('..')) return false;
  if (process.platform !== 'win32') return true;
  // Reject device namespaces, alternate streams and drive-relative paths. Keep normal UNC shares.
  return (
    /^(?:[a-z]:[\\/]|[\\/]{2}[^.?\\/][^\\/]*[\\/][^\\/]+)/i.test(value) &&
    !value.slice(2).includes(':')
  );
}

function outputPath(value: unknown, format: unknown): boolean {
  return (
    value === undefined || (absolutePath(value) && extname(value).toLowerCase() === '.' + format)
  );
}

const defaults = createDefaultSettings('') as Fields;
const specialSettings: Record<string, Check> = {
  theme: oneOf(['dark', 'light', 'system']),
  interfaceLanguage: oneOf(['en_US', 'tr_TR', 'zh_CN']),
  reduceMotion: oneOf(['system', 'on', 'off']),
  lastMediaTab: oneOf(['history', 'queue']),
  defaultSearchPlatform: oneOf(['last', 'youtube', 'youtubeMusic', 'soundcloud']),
  historyLimitItems: (v) => index(v) && v >= 1 && v <= 5000,
  historyRetentionDays: oneOf([0, 7, 30, 90]),
  logRetentionDays: oneOf([0, 1, 7, 30, 90]),
  cacheLimitMb: (v) => index(v) && v >= 1 && v <= 500,
  simultaneousDownloads: (v) => index(v) && v >= 1 && v <= 5,
  retryFailedDownloads: (v) => index(v) && v <= 5,
  speedLimitMbps: (v) => typeof v === 'number' && v >= 0 && v <= 10000,
  maxRecentSearches: (v) => index(v) && v >= 1 && v <= 100,
  cookiesBrowser: oneOf([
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
  gpuVideoEncoding: oneOf(['auto', 'cpu', 'nvenc', 'qsv', 'amf', 'videotoolbox', 'vaapi']),
  preferredVideoCodec: oneOf(VIDEO_CODECS.filter((codec) => codec !== 'prores')),
  duplicateQueueItems: oneOf(['ask', 'allow', 'skip']),
  newItemsPosition: oneOf(['top', 'bottom']),
  defaultDownloadLocation: absolutePath,
  lastDownloadDirectory: optional(absolutePath),
  lastAutomaticUpdateCheckAt: optional(text),
  lastNotifiedAppVersion: optional(text)
};

// The settings service normalizes presentation values. Validate their types and all
// privileged options here, before login registration, retention or native calls.
function settingsPatch(value: unknown): boolean {
  return (
    record(value) &&
    Object.entries(value).every(([key, input]) => {
      if (!Object.hasOwn(defaults, key)) return false;
      if (Object.hasOwn(specialSettings, key)) return specialSettings[key](input);
      const expected = defaults[key];
      if (record(expected))
        return (
          record(input) &&
          Object.entries(input).every(([name, v]) => Object.hasOwn(expected, name) && flag(v))
        );
      if (typeof expected === 'number') return Number.isFinite(input);
      if (typeof expected === 'string') return text(input) && input.length <= 4096;
      return flag(input);
    })
  );
}

function settings(value: unknown): boolean {
  return (
    record(value) &&
    absolutePath(value.defaultDownloadLocation) &&
    flag(value.createFolderPerDownload) &&
    text(value.cookiesBrowser) &&
    settingsPatch(value)
  );
}

const choice = (v: unknown): boolean => v === 'auto' || positive(v);
const exportOptions = fields({
  outputFormat: oneOf(OUTPUT_FORMATS),
  videoCodec: oneOf(VIDEO_CODECS),
  audioCodec: oneOf(AUDIO_CODECS),
  resolution: choice,
  videoBitrate: choice,
  audioBitrate: choice,
  frameRate: choice
});

function exportSettings(v: unknown): boolean {
  return (
    record(v) &&
    exportOptions(v) &&
    (v.trimStartSeconds === 0 || positive(v.trimStartSeconds)) &&
    (v.trimEndSeconds === undefined ||
      (positive(v.trimEndSeconds) && v.trimEndSeconds > v.trimStartSeconds)) &&
    outputPath(v.savePath, v.outputFormat)
  );
}

const webSource = (value: unknown): boolean => isWebLink(value) && validateUrl(value).isValid;
const playlistEntry = (v: unknown): boolean =>
  record(v) &&
  text(v.id) &&
  text(v.title) &&
  ((v.url === '' && v.unavailable === true) || webSource(v.url));
const metadata = fields({
  requestId: id,
  title: text,
  url: webSource,
  webpageUrl: optional(webSource),
  formats: list(fields({ id: text, extension: text })),
  containers: list(text),
  audioCodecs: list(text),
  videoCodecs: list(text),
  // A provider can report zero for an unknown frame rate. The selection logic
  // already filters unsupported rates when offering choices.
  fpsOptions: list((v) => v === 0 || positive(v)),
  playlist: optional(fields({ entries: list(playlistEntry) })),
  fetchLogPath: optional(absolutePath)
});
function download(value: unknown): boolean {
  return (
    record(value) &&
    record(value.exportSettings) &&
    exportSettings(value.exportSettings) &&
    outputPath(value.outputPath, value.exportSettings.outputFormat) &&
    settings(value.settings) &&
    metadata(value.metadata)
  );
}

function previewHeaders(v: unknown): boolean {
  return (
    record(v) &&
    Object.entries(v).every(
      ([key, value]) =>
        /^[\w-]{1,128}$/.test(key) && text(value) && !/[\r\n]/.test(value) && value.length <= 8192
    )
  );
}

const thumbnail = fields({ url: isWebLink, title: optional(text) });
const item = fields({ itemId: id });
const entry = fields({ entryId: id });

// Each newly registered handler must declare its payload contract here.
export const requestRules = {
  [channels.app.environment]: none,
  [channels.search.online]: (v) =>
    record(v) && id(v.requestId) && index(v.offset) && isSearchQuery(v),
  [channels.search.cancel]: id,
  [channels.search.local]: fields({
    query: (v) => text(v) && v.length <= MAX_QUERY_LENGTH,
    urls: list(text),
    queueLimit: index,
    historyLimit: index
  }),
  [channels.search.getSettings]: none,
  [channels.search.saveSettings]: fields({
    provider: (v) => v === null || isSearchProvider(v),
    includeHistory: flag,
    includeQueue: flag,
    recent: list(isSearchQuery)
  }),
  [channels.settings.get]: none,
  [channels.settings.update]: settingsPatch,
  [channels.settings.reset]: none,
  [channels.settings.getExportPreferences]: none,
  [channels.settings.saveExportPreferences]: fields({
    lastUsed: exportOptions,
    presets: list(fields({ id: text, label: text, settings: exportOptions }))
  }),
  [channels.settings.chooseOutputPath]: fields({
    title: text,
    outputFormat: oneOf(OUTPUT_FORMATS),
    currentPath: optional(absolutePath),
    defaultDirectory: optional(absolutePath),
    directoryOnly: optional(flag)
  }),
  [channels.clipboard.readText]: none,
  [channels.clipboard.writeText]: text,
  [channels.thumbnail.download]: thumbnail,
  [channels.thumbnail.copyImage]: thumbnail,
  [channels.thumbnail.openExternal]: thumbnail,
  [channels.shell.openPath]: fields({ path: absolutePath }),
  [channels.system.detectCookieBrowsers]: none,
  [channels.video.fetchMetadata]: fields({
    requestId: id,
    url: webSource,
    settings,
    forceRefresh: optional(flag),
    allowPlaylist: optional(flag)
  }),
  [channels.video.cancelMetadata]: fields({ requestId: id }),
  [channels.video.fetchScrubPreviewFragment]: fields({
    url: isWebLink,
    headers: optional(previewHeaders)
  }),
  [channels.video.getCacheSummary]: none,
  [channels.video.clearCache]: none,
  [channels.download.start]: download,
  [channels.download.cancel]: none,
  [channels.logs.latest]: none,
  [channels.logs.read]: fields({
    logPath: absolutePath,
    maxBytes: optional(index),
    before: optional((v) => v === null || index(v))
  }),
  [channels.logs.copyAll]: fields({ logPath: absolutePath }),
  [channels.queue.get]: none,
  [channels.queue.add]: download,
  [channels.queue.addPlaylist]: (v) =>
    record(v) &&
    download(v) &&
    record(v.metadata) &&
    record(v.metadata.playlist) &&
    list(index)(v.indices) &&
    flag(v.includeDuplicates),
  [channels.queue.start]: none,
  [channels.queue.pause]: none,
  [channels.queue.resume]: none,
  [channels.queue.cancelActive]: optional(list(id)),
  [channels.queue.skipActive]: optional(id),
  [channels.queue.remove]: item,
  [channels.queue.removeMany]: fields({ itemIds: list(id) }),
  [channels.queue.reorder]: fields({ itemId: id, direction: oneOf(['up', 'down']) }),
  [channels.queue.move]: fields({ itemId: id, targetIndex: index }),
  [channels.queue.moveMany]: fields({ itemIds: list(id), targetIndex: index }),
  [channels.queue.updateExportSettings]: fields({ itemId: id, exportSettings }),
  [channels.queue.retry]: item,
  [channels.queue.clear]: none,
  [channels.history.get]: fields({ offset: index, limit: index, includeEntryId: optional(id) }),
  [channels.history.remove]: entry,
  [channels.history.removeMany]: fields({ entryIds: list(id) }),
  [channels.history.clear]: none,
  [channels.history.recordFetch]: (v) =>
    record(v) &&
    download(v) &&
    optional(absolutePath)(v.logPath) &&
    (v.status === 'fetched' || v.status === 'fetch_failed') &&
    optional(text)(v.error),
  [channels.history.updateExportSettings]: fields({ entryId: id, exportSettings }),
  [channels.history.requeue]: entry,
  [channels.history.startDownload]: entry,
  [channels.history.getFileSize]: entry,
  [channels.history.openOutput]: entry,
  [channels.history.openMedia]: entry,
  [channels.history.openFolder]: entry,
  [channels.history.copySource]: entry,
  [channels.updates.getState]: none,
  [channels.updates.checkNow]: none,
  [channels.updates.checkEngine]: oneOf(['automatic', 'check', 'install']),
  [channels.updates.download]: none,
  [channels.updates.install]: none,
  [channels.updates.continueWithoutUpdate]: none,
  [channels.updates.openReleasePage]: (v) => text(v) && /^[\w.+-]{1,128}$/.test(v),
  [channels.window.action]: oneOf(['minimize', 'toggleMaximize', 'close']),
  [channels.window.setAlwaysOnTop]: flag,
  [channels.window.setMinimumHeight]: height,
  [channels.window.setCompactMode]: (v) =>
    record(v) && (v.enabled === false || (v.enabled === true && height(v.contentHeight)))
} satisfies Record<string, Check>;
