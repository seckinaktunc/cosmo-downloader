export type IpcErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNSUPPORTED_URL'
  | 'BINARY_MISSING'
  | 'PROCESS_FAILED'
  | 'CANCELLED'
  | 'BUSY'
  | 'NOT_FOUND'
  | 'UPDATE_UNAVAILABLE'
  | 'UNKNOWN';

export type IpcError = {
  code: IpcErrorCode;
  message: string;
  details?: string;
};

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcError };

export type DownloadStage =
  | 'idle'
  | 'validating'
  | 'fetching_metadata'
  | 'ready'
  | 'downloading'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type OutputFormat = 'mp4' | 'mkv' | 'mov' | 'webm' | 'mp3' | 'wav';
export type VideoCodec = 'auto' | 'av1' | 'vp9' | 'prores' | 'h265' | 'h264';
export type AudioCodec = 'auto' | 'opus' | 'vorbis' | 'aac' | 'm4a' | 'mp3';
export type CookieBrowser =
  | 'none'
  | 'chrome'
  | 'chromium'
  | 'edge'
  | 'firefox'
  | 'brave'
  | 'opera'
  | 'vivaldi'
  | 'safari'
  | 'whale';

export type CookieBrowserOption = {
  id: CookieBrowser;
  label: string;
  exists: boolean;
};

export type PreferencesSection =
  | 'general'
  | 'metadata'
  | 'appearance'
  | 'downloads'
  | 'queue'
  | 'notifications'
  | 'search'
  | 'history'
  | 'updates'
  | 'advanced';

export type PreferencesSectionsExpanded = Record<'general' | 'metadata', boolean> &
  Partial<Record<PreferencesSection, boolean>>;

export type HistoryVisibilityCategory = 'downloaded' | 'fetched' | 'failed' | 'cancelled';
export type HistoryVisibility = Record<HistoryVisibilityCategory, boolean>;

export type MediaTab = 'history' | 'queue';
export type Theme = 'light' | 'dark' | 'system';
export type NotificationEvents = Record<'completed' | 'failed' | 'cancelled', boolean>;

export type AppSettings = {
  launchAtStartup?: boolean;
  startMinimized?: boolean;
  closeToTray?: boolean;
  ambientLightIntensity?: number;
  windowTransparency?: number;
  reduceMotion?: 'system' | 'on' | 'off';
  fileNameTemplate?: string;
  rememberLastDownloadLocation?: boolean;
  defaultExportPreset?: string;
  speedLimitMbps?: number;
  simultaneousDownloads?: number;
  retryFailedDownloads?: number;
  preventSleep?: boolean;
  removeCompletedItems?: boolean;
  duplicateQueueItems?: 'ask' | 'allow' | 'skip';
  newItemsPosition?: 'top' | 'bottom';
  desktopNotifications?: boolean;
  notifyWhen?: NotificationEvents;
  taskbarProgress?: boolean;
  defaultSearchPlatform?: 'last' | import('./search').SearchProvider;
  rememberRecentSearches?: boolean;
  maxRecentSearches?: number;
  autoPasteLinks?: boolean;
  recordHistory?: boolean;
  historyRetentionDays?: 0 | 7 | 30 | 90;
  autoUpdateEngine?: boolean;
  gpuVideoEncoding?: 'auto' | 'cpu' | 'nvenc' | 'qsv' | 'amf' | 'videotoolbox' | 'vaapi';
  preferredVideoCodec?: Exclude<VideoCodec, 'prores'>;
  logRetentionDays?: 0 | 1 | 7 | 30 | 90;
  hardwareAcceleration: boolean;
  automaticUpdates: boolean;
  lastAutomaticUpdateCheckAt?: string;
  lastNotifiedAppVersion?: string;
  createFolderPerDownload: boolean;
  defaultDownloadLocation: string;
  lastDownloadDirectory?: string;
  interfaceLanguage: string;
  theme?: Theme;
  cookiesBrowser: CookieBrowser;
  alwaysOnTop: boolean;
  compactMode: boolean;
  ambientLightEnabled?: boolean;
  lastMediaTab?: MediaTab;
  clipboardPrefetchEnabled: boolean;
  cacheLimitMb: number;
  historyLimitItems: number;
  historyVisibility?: HistoryVisibility;
  preferencesSectionsExpanded: PreferencesSectionsExpanded;
};

export type NestedSettingsKey = 'preferencesSectionsExpanded' | 'notifyWhen' | 'historyVisibility';
export type SettingsUpdate = Partial<Omit<AppSettings, NestedSettingsKey>> & {
  [K in NestedSettingsKey]?: Partial<NonNullable<AppSettings[K]>>;
};

export type ResetPreferencesResult = {
  settings: AppSettings;
  exportPreferences: import('./exportPreferences').ExportPreferences;
};

export type CompactModeRequest = { enabled: false } | { enabled: true; contentHeight: number };

export type VideoFormat = {
  id: string;
  extension: string;
  container?: string;
  resolution?: string;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  audioBitrate?: number;
  filesize?: number;
  filesizeApprox?: number;
  protocol?: string;
};

export type ScrubPreviewHeaders = Record<string, string>;

export type ScrubPreviewFragment = {
  url: string;
  durationSeconds: number;
  frameCount: number;
};

export type ScrubPreviewStoryboard = {
  kind: 'storyboard';
  tileWidth: number;
  tileHeight: number;
  columns: number;
  rows: number;
  frameRate: number;
  frameStepSeconds: number;
  totalDurationSeconds: number;
  headers?: ScrubPreviewHeaders;
  fragments: ScrubPreviewFragment[];
};

export type PlaylistEntry = {
  /** Unique within this playlist, including repeated tracks. */
  id: string;
  title: string;
  url: string;
  thumbnail?: string;
  duration?: number;
  uploader?: string;
  unavailable?: boolean;
};

export type VideoMetadata = {
  mediaId?: string;
  uploadDate?: string;
  playlistTitle?: string;
  playlistIndex?: number;
  requestId: string;
  /** The preview log stays with this media even after its history row becomes a download. */
  fetchLogPath?: string;
  playlist?: { entries: PlaylistEntry[] };
  /** A lightweight queued entry that still needs its own stream metadata. */
  playlistEntry?: boolean;
  fetchedAt?: string;
  url: string;
  webpageUrl?: string;
  platform?: string;
  title: string;
  thumbnail?: string;
  description?: string;
  uploader?: string;
  uploaderUrl?: string;
  duration?: number;
  scrubPreview?: ScrubPreviewStoryboard;
  maxResolution?: number;
  containers: string[];
  videoCodecs: string[];
  audioCodecs: string[];
  fpsOptions: number[];
  formats: VideoFormat[];
};

export type ExportSettings = {
  outputFormat: OutputFormat;
  resolution: number | 'auto';
  videoBitrate: number | 'auto';
  audioBitrate: number | 'auto';
  frameRate: number | 'auto';
  trimStartSeconds: number;
  trimEndSeconds?: number;
  videoCodec: VideoCodec;
  audioCodec: AudioCodec;
  savePath?: string;
};

export type DownloadStartRequest = {
  metadata: VideoMetadata;
  exportSettings: ExportSettings;
  settings: AppSettings;
  outputPath?: string;
};

export type FetchMetadataRequest = {
  requestId: string;
  url: string;
  settings: AppSettings;
  forceRefresh?: boolean;
  allowPlaylist?: boolean;
};

export type FetchScrubPreviewFragmentRequest = {
  url: string;
  headers?: ScrubPreviewHeaders;
};

export type FetchScrubPreviewFragmentResult = {
  dataUrl: string;
};

export type MetadataFetchSource = 'fresh' | 'prefetch_cache' | 'prefetch_attach';

export type FetchMetadataResponse = {
  requestId: string;
  source: MetadataFetchSource;
  logPath?: string;
  result: IpcResult<VideoMetadata>;
};

export type CancelMetadataRequest = {
  requestId: string;
};

export type MetadataFetchState = 'started' | 'succeeded' | 'failed' | 'cancelled';

export type MetadataFetchLifecycleEvent = {
  requestId: string;
  url: string;
  logPath: string;
  state: MetadataFetchState;
  timestamp: string;
};

export type VideoCacheSummary = {
  sizeBytes: number;
  hasClearableEntries: boolean;
};

export type DownloadProgress = {
  stage: DownloadStage;
  stageLabel: string;
  percentage?: number;
  speed?: string;
  eta?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  outputPath?: string;
  logPath?: string;
  message?: string;
  queuedItemId?: string;
  queueIndex?: number;
  queueTotal?: number;
};

export type DownloadLogRequest = {
  logPath: string;
};

export type MediaLogSource = {
  source: 'history' | 'queue' | 'preview';
  title: string;
  logPath: string;
};

export type DownloadLogReadRequest = DownloadLogRequest & {
  maxBytes?: number;
  /** Exclusive byte cursor. null starts at the newest row. Omit for a bounded byte tail. */
  before?: number | null;
};

export type DownloadLogReadResult = {
  logPath: string;
  content: string;
  size: number;
  bytesRead: number;
  truncated: boolean;
  /** Cursor for the next older page. Zero means the first row is loaded. */
  startOffset?: number;
  updatedAt?: string;
};

export type DownloadLogAppend = {
  logPath: string;
  lines: string[];
  timestamp: string;
  /** Exclusive byte offset of these rows, for reconciling an in-flight page read. */
  endOffset?: number;
};

export type AppEnvironment = {
  name: string;
  platform: NodeJS.Platform;
  isPackaged: boolean;
  version: string;
  hardwareAccelerationAvailable: boolean;
};

export type WindowAction = 'minimize' | 'toggleMaximize' | 'close';

export type QueueItemStatus =
  'pending' | 'active' | 'paused' | 'completed' | 'failed' | 'cancelled';

export type QueueItem = {
  id: string;
  playlistRequestId?: string;
  metadata: VideoMetadata;
  exportSettings: ExportSettings;
  settings: AppSettings;
  status: QueueItemStatus;
  createdAt: string;
  updatedAt: string;
  outputPath?: string;
  requestedOutputPath?: string;
  logPath?: string;
  error?: string;
  progress?: DownloadProgress;
  historyEntryId?: string;
};

export type QueueSnapshot = {
  items: QueueItem[];
  /** Only sent on an explicit read to hydrate a new renderer. */
  progressById?: Record<string, DownloadProgress>;
  activeItemId?: string;
  paused: boolean;
  /** Unique downloads started in this run, including concurrent and already pruned items. */
  run?: { position: number; total: number };
};

export type QueueProgressEvent = {
  itemId: string;
  progress?: DownloadProgress;
  logPath?: string;
  updatedAt: string;
  cleared: boolean;
};

export type QueueAddRequest = DownloadStartRequest;

export type QueueAddPlaylistRequest = Pick<
  QueueAddRequest,
  'metadata' | 'settings' | 'exportSettings'
> & {
  /** Zero-based positions in metadata.playlist.entries. */
  indices: number[];
  includeDuplicates: boolean;
};

export type QueueAddPlaylistResult = {
  snapshot: QueueSnapshot;
  added: number;
  skipped: number;
};

export type QueueReorderRequest = {
  itemId: string;
  direction: 'up' | 'down';
};

export type QueueMoveRequest = {
  itemId: string;
  targetIndex: number;
};

export type QueueMoveManyRequest = {
  itemIds: string[];
  targetIndex: number;
};

export type QueueExportSettingsUpdateRequest = {
  itemId: string;
  exportSettings: ExportSettings;
};

export type QueueBulkRequest = {
  itemIds: string[];
};

export type QueueItemRequest = {
  itemId: string;
};

export type FetchHistoryStatus = 'fetched' | 'fetch_failed';

export type DownloadHistoryStatus =
  FetchHistoryStatus | 'started' | 'completed' | 'failed' | 'cancelled';

export type DownloadHistoryEntry = {
  id: string;
  queueItemId?: string;
  metadata: VideoMetadata;
  exportSettings: ExportSettings;
  settings: AppSettings;
  status: DownloadHistoryStatus;
  createdAt: string;
  updatedAt: string;
  outputPath?: string;
  logPath?: string;
  error?: string;
};

export type HistoryItemRequest = {
  entryId: string;
};

export type HistoryExportSettingsUpdateRequest = {
  entryId: string;
  exportSettings: ExportSettings;
};

export type HistoryBulkRequest = {
  entryIds: string[];
};

export type HistoryListRequest = {
  offset: number;
  limit: number;
  includeEntryId?: string;
};

export type HistoryListResult = {
  entries: DownloadHistoryEntry[];
  totalCount: number;
  storedCount?: number;
  selectedEntry?: DownloadHistoryEntry;
};

export type HistoryChangedEvent = {
  totalCount: number;
  visibilityChanged?: boolean;
};

export type RecordFetchHistoryRequest = {
  metadata: VideoMetadata;
  exportSettings: ExportSettings;
  settings: AppSettings;
  status: FetchHistoryStatus;
  logPath: string;
  error?: string;
};

export type ChooseOutputPathRequest = {
  title: string;
  outputFormat: OutputFormat;
  directoryOnly?: boolean;
  currentPath?: string;
  defaultDirectory?: string;
};

export type ChooseOutputPathResult = {
  filePath: string;
  directory: string;
};

export type ThumbnailRequest = {
  url: string;
  title?: string;
};

export type OpenPathRequest = {
  path: string;
};

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not_available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'unavailable';

export type UpdateInfoSummary = {
  version: string;
  releaseName?: string;
  releaseDate?: string;
  releaseNotes?: string;
};

export type UpdateDownloadProgress = {
  percent: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
};

export type UpdateState = {
  status: UpdateStatus;
  updateInfo?: UpdateInfoSummary;
  progress?: UpdateDownloadProgress;
  error?: string;
  checkedAt?: string;
  unavailableReason?: string;
};

export type SplashEvent =
  { kind: 'show-continue-link' } | { kind: 'auto-close-soon'; reason: 'error'; delayMs: number };
