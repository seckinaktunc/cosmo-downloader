import { withCookieConsent } from './cookieConsent';
import { app, clipboard, webContents } from 'electron';
import { randomUUID } from 'crypto';
import { existsSync, rmSync, statSync } from 'fs';
import { join } from 'path';
import { IPC_CHANNELS } from '../../shared/ipc';
import { classifyVideoUrl, extractFirstValidUrlFromText, validateUrl } from '../../shared/url';
import type {
  AppSettings,
  FetchMetadataRequest,
  FetchMetadataResponse,
  IpcError,
  IpcResult,
  MetadataFetchLifecycleEvent,
  VideoMetadata
} from '../../shared/types';
import type { CacheBudgetCoordinator } from './cacheBudgetCoordinator';
import { VideoMetadataService } from './videoMetadataService';

type SharedFetchOperation = {
  id: string;
  cacheKey: string;
  normalizedUrl: string;
  settings: AppSettings;
  visibleRequestIds: Set<string>;
  hiddenOwner: boolean;
  visibleAdopted: boolean;
  logOwnedByCache: boolean;
  logPath: string;
  promise: Promise<IpcResult<VideoMetadata>>;
};

type InflightCacheEntry = {
  state: 'inflight';
  operation: SharedFetchOperation;
};

type SettledCacheEntry = {
  state: 'succeeded' | 'failed';
  normalizedUrl: string;
  result: IpcResult<VideoMetadata>;
  logPath?: string;
  logOwnedByCache: boolean;
};

type CacheEntry = InflightCacheEntry | SettledCacheEntry;

type PreparedUrl =
  | { ok: true; normalizedUrl: string; cacheKey: string; localFailure?: IpcError }
  | { ok: false; error: IpcError };

function now(): string {
  return new Date().toISOString();
}

function broadcast(channel: string, payload: unknown): void {
  for (const contents of webContents.getAllWebContents()) {
    if (!contents.isDestroyed()) {
      contents.send(channel, payload);
    }
  }
}

function createCacheKey(
  normalizedUrl: string,
  settings: Pick<AppSettings, 'cookiesBrowser'>
): string {
  return `${normalizedUrl}\u001f${settings.cookiesBrowser}`;
}

function cloneMetadataForRequestId(metadata: VideoMetadata, requestId: string): VideoMetadata {
  return { ...metadata, requestId };
}

function cloneResultForRequestId(
  result: IpcResult<VideoMetadata>,
  requestId: string
): IpcResult<VideoMetadata> {
  if (!result.ok) {
    return {
      ok: false,
      error: {
        ...result.error
      }
    };
  }

  return {
    ok: true,
    data: cloneMetadataForRequestId(result.data, requestId)
  };
}

function getFileSize(filePath: string | undefined): number {
  if (!filePath || !existsSync(filePath)) {
    return 0;
  }

  try {
    return statSync(filePath).size;
  } catch {
    return 0;
  }
}

function removeFile(filePath: string | undefined): void {
  if (!filePath || !existsSync(filePath)) {
    return;
  }

  try {
    rmSync(filePath, { force: true });
  } catch {
    // Best effort cleanup.
  }
}

function getSerializedResultSize(result: IpcResult<VideoMetadata>): number {
  return Buffer.byteLength(JSON.stringify(result), 'utf8');
}

function toLifecycleState(result: IpcResult<VideoMetadata>): MetadataFetchLifecycleEvent['state'] {
  if (result.ok) {
    return 'succeeded';
  }

  return result.error.code === 'CANCELLED' ? 'cancelled' : 'failed';
}

export class VideoMetadataCoordinator {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly visibleRequestToOperation = new Map<string, string>();
  // Cache eviction can request cancellation before the child and log writer close.
  // Keep the operation here until its promise settles so shutdown still joins it.
  private readonly operations = new Map<string, SharedFetchOperation>();
  private disposed = false;
  private clipboardPollTimer: NodeJS.Timeout | null = null;
  private clipboardDebounceTimer: NodeJS.Timeout | null = null;
  private lastClipboardText?: string;
  private pendingClipboardUrl: string | null = null;
  private activeHiddenOperationId: string | null = null;
  private playlistPreview?: { requestId: string; browser: AppSettings['cookiesBrowser'] };

  constructor(
    private readonly metadataService: VideoMetadataService,
    private readonly getSettings: () => AppSettings,
    private readonly logsDirectory: string = join(app.getPath('userData'), 'logs'),
    private readonly clipboardPollMs: number = 500,
    private readonly prefetchDebounceMs: number = 600,
    private readonly cacheBudgetCoordinator?: CacheBudgetCoordinator,
    private readonly onCopiedLink?: (url: string) => void
  ) {}

  startClipboardWatcher(): void {
    if (this.disposed || this.clipboardPollTimer) {
      return;
    }

    let reading = false;
    const poll = async (): Promise<void> => {
      if (reading || this.disposed) return;
      const preferences = this.getSettings();
      if (
        !preferences.clipboardPrefetchEnabled &&
        !(this.onCopiedLink && preferences.autoPasteLinks)
      ) {
        this.lastClipboardText = undefined;
        return;
      }
      reading = true;
      try {
        const value = await clipboard.readText();
        if (this.disposed) return;
        const previous = this.lastClipboardText;
        this.lastClipboardText = value;
        if (previous !== undefined && previous !== value) this.onClipboardTextChanged(value);
      } catch {
        // The OS may temporarily deny clipboard access. Start fresh on recovery.
        this.lastClipboardText = undefined;
      } finally {
        reading = false;
      }
    };
    void poll();
    this.clipboardPollTimer = setInterval(() => void poll(), this.clipboardPollMs);
  }

  cancel(requestId: string): void {
    const operationId = this.visibleRequestToOperation.get(requestId);
    if (!operationId) {
      this.metadataService.cancel(requestId);
      return;
    }

    this.visibleRequestToOperation.delete(requestId);
    const operation = this.operations.get(operationId);
    if (!operation) {
      this.metadataService.cancel(operationId);
      return;
    }

    operation.visibleRequestIds.delete(requestId);
    if (requestId !== operation.id) {
      this.emitLifecycle(requestId, operation.normalizedUrl, operation.logPath, 'cancelled');
    }

    if (operation.visibleRequestIds.size === 0 && !operation.hiddenOwner) {
      this.metadataService.cancel(operation.id);
    }
  }

  playlistBrowser(requestId: string): AppSettings['cookiesBrowser'] | undefined {
    if (this.playlistPreview?.requestId === requestId) return this.playlistPreview.browser;
    return undefined;
  }

  async fetch(request: FetchMetadataRequest): Promise<FetchMetadataResponse> {
    if (this.disposed) {
      return {
        requestId: request.requestId,
        source: 'fresh',
        result: { ok: false, error: { code: 'CANCELLED', message: 'Application is closing.' } }
      };
    }
    const settings = withCookieConsent(request.settings, this.getSettings());
    const prepared = this.prepareUrl(request.url, settings);
    if (!prepared.ok) {
      return {
        requestId: request.requestId,
        source: 'fresh',
        result: {
          ok: false,
          error: prepared.error
        }
      };
    }

    const response = await this.fetchPrepared(
      request.requestId,
      prepared.normalizedUrl,
      settings,
      prepared.cacheKey,
      prepared.localFailure,
      Boolean(request.forceRefresh)
    );
    // A queue entry must resolve to a single item, including on a cache hit.
    // Do not poison the preview cache if that entry is itself a collection.
    if (request.allowPlaylist === false && response.result.ok && response.result.data.playlist) {
      return {
        ...response,
        result: {
          ok: false,
          error: { code: 'UNSUPPORTED_URL', message: 'Nested playlists are not supported.' }
        }
      };
    }
    // A live playlist can be queued even with history disabled. Remember only
    // the consent used by its visible request, including on a cache hit.
    if (response.result.ok && response.result.data.playlist) {
      this.playlistPreview = {
        requestId: response.result.data.requestId,
        browser: settings.cookiesBrowser
      };
    }
    return response;
  }

  hasClearableCacheEntries(): boolean {
    for (const entry of this.cache.values()) {
      if (entry.state === 'inflight') {
        if (entry.operation.hiddenOwner && !entry.operation.visibleAdopted) {
          return true;
        }
        continue;
      }

      return true;
    }

    return false;
  }

  getHiddenOperationSize(): number {
    const active = this.activeHiddenOperationId
      ? this.operations.get(this.activeHiddenOperationId)
      : undefined;
    return active?.hiddenOwner && !active.visibleAdopted ? getFileSize(active.logPath) : 0;
  }

  getClearableCacheSizeBytes(): number {
    let sizeBytes = 0;

    for (const entry of this.cache.values()) {
      if (entry.state === 'inflight') {
        if (entry.operation.hiddenOwner && !entry.operation.visibleAdopted) {
          sizeBytes += getFileSize(entry.operation.logPath);
        }
        continue;
      }

      sizeBytes += this.getSettledEntrySize(entry);
    }

    return sizeBytes;
  }

  clearCacheEntries(): void {
    if (this.clipboardDebounceTimer) {
      clearTimeout(this.clipboardDebounceTimer);
      this.clipboardDebounceTimer = null;
    }
    this.pendingClipboardUrl = null;

    for (const [cacheKey, entry] of Array.from(this.cache.entries())) {
      if (entry.state === 'inflight') {
        if (entry.operation.hiddenOwner && !entry.operation.visibleAdopted) {
          this.metadataService.cancel(entry.operation.id);
          if (entry.operation.logOwnedByCache) {
            removeFile(entry.operation.logPath);
          }
          this.cache.delete(cacheKey);
          if (this.activeHiddenOperationId === entry.operation.id) {
            this.activeHiddenOperationId = null;
          }
        }
        continue;
      }

      this.deleteSettledCacheEntry(cacheKey, entry);
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const pending = Array.from(this.operations.values(), (operation) => operation.promise);
    for (const operation of this.operations.values()) this.metadataService.cancel(operation.id);
    if (this.clipboardPollTimer) {
      clearInterval(this.clipboardPollTimer);
      this.clipboardPollTimer = null;
    }

    if (this.clipboardDebounceTimer) {
      clearTimeout(this.clipboardDebounceTimer);
      this.clipboardDebounceTimer = null;
    }

    for (const [cacheKey, entry] of Array.from(this.cache.entries())) {
      if (entry.state === 'inflight') {
        if (entry.operation.hiddenOwner && !entry.operation.visibleAdopted) {
          if (entry.operation.logOwnedByCache) {
            removeFile(entry.operation.logPath);
          }
        }
        this.cache.delete(cacheKey);
        continue;
      }

      this.deleteSettledCacheEntry(cacheKey, entry);
    }

    this.visibleRequestToOperation.clear();
    this.pendingClipboardUrl = null;
    this.activeHiddenOperationId = null;
    await Promise.allSettled(pending);
  }

  private prepareUrl(inputUrl: string, settings: AppSettings): PreparedUrl {
    const validation = validateUrl(inputUrl);
    if (!validation.isValid || !validation.normalized) {
      return {
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: validation.reason ?? 'Invalid URL.'
        }
      };
    }

    const normalizedUrl = validation.normalized;
    const cacheKey = createCacheKey(normalizedUrl, settings);
    const kind = classifyVideoUrl(normalizedUrl);

    if (kind === 'channel') {
      return {
        ok: true,
        normalizedUrl,
        cacheKey,
        localFailure: {
          code: 'UNSUPPORTED_URL',
          message: 'Channel links are not supported.'
        }
      };
    }

    return { ok: true, normalizedUrl, cacheKey };
  }

  private async fetchPrepared(
    requestId: string,
    normalizedUrl: string,
    settings: AppSettings,
    cacheKey: string,
    localFailure: IpcError | undefined,
    forceRefresh: boolean
  ): Promise<FetchMetadataResponse> {
    if (!forceRefresh) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        return this.consumeCachedEntry(requestId, cacheKey, cached);
      }
    } else {
      const existing = this.cache.get(cacheKey);
      if (existing?.state === 'inflight') {
        if (existing.operation.hiddenOwner && !existing.operation.visibleAdopted) {
          this.metadataService.cancel(existing.operation.id);
          if (existing.operation.logOwnedByCache) {
            removeFile(existing.operation.logPath);
          }
          this.cache.delete(cacheKey);
        } else {
          return this.attachToOperation(requestId, existing.operation);
        }
      } else if (existing) {
        this.deleteSettledCacheEntry(cacheKey, existing);
      }
    }

    if (localFailure) {
      const result: IpcResult<VideoMetadata> = {
        ok: false,
        error: localFailure
      };
      const settledEntry: SettledCacheEntry = {
        state: 'failed',
        normalizedUrl,
        result,
        logOwnedByCache: false
      };
      this.cache.set(cacheKey, settledEntry);
      this.registerSettledCacheEntry(cacheKey, settledEntry);
      return {
        requestId,
        source: 'fresh',
        result
      };
    }

    const operation = this.startOperation(requestId, normalizedUrl, settings, cacheKey, {
      hiddenOwner: false,
      logOwnedByCache: false
    });

    const result = await operation.promise;
    return {
      requestId,
      source: 'fresh',
      logPath: existsSync(operation.logPath) ? operation.logPath : undefined,
      result: cloneResultForRequestId(result, requestId)
    };
  }

  private consumeCachedEntry(
    requestId: string,
    cacheKey: string,
    entry: CacheEntry
  ): Promise<FetchMetadataResponse> | FetchMetadataResponse {
    if (entry.state === 'inflight') {
      return this.attachToOperation(requestId, entry.operation);
    }

    entry.logOwnedByCache = false;
    this.registerSettledCacheEntry(cacheKey, entry);
    return {
      requestId,
      source: 'prefetch_cache',
      logPath: entry.logPath,
      result: cloneResultForRequestId(entry.result, requestId)
    };
  }

  private async attachToOperation(
    requestId: string,
    operation: SharedFetchOperation
  ): Promise<FetchMetadataResponse> {
    operation.visibleRequestIds.add(requestId);
    this.visibleRequestToOperation.set(requestId, operation.id);

    if (operation.hiddenOwner) {
      operation.visibleAdopted = true;
      operation.logOwnedByCache = false;
    }

    this.emitLifecycle(requestId, operation.normalizedUrl, operation.logPath, 'started');
    const result = await operation.promise;

    return {
      requestId,
      source: 'prefetch_attach',
      logPath: existsSync(operation.logPath) ? operation.logPath : undefined,
      result: cloneResultForRequestId(result, requestId)
    };
  }

  private startOperation(
    operationId: string,
    normalizedUrl: string,
    settings: AppSettings,
    cacheKey: string,
    options: {
      hiddenOwner: boolean;
      logOwnedByCache: boolean;
    }
  ): SharedFetchOperation {
    const operation: SharedFetchOperation = {
      id: operationId,
      cacheKey,
      normalizedUrl,
      settings,
      visibleRequestIds: options.hiddenOwner ? new Set<string>() : new Set<string>([operationId]),
      hiddenOwner: options.hiddenOwner,
      visibleAdopted: false,
      logOwnedByCache: options.logOwnedByCache,
      logPath: join(this.logsDirectory, `${operationId}.log`),
      promise: Promise.resolve({ ok: false, error: { code: 'UNKNOWN', message: 'Not started.' } })
    };

    if (!options.hiddenOwner) {
      this.visibleRequestToOperation.set(operationId, operationId);
    }

    this.operations.set(operationId, operation);
    this.cache.set(cacheKey, { state: 'inflight', operation });
    if (options.hiddenOwner) {
      this.activeHiddenOperationId = operationId;
    }

    operation.promise = this.metadataService
      .fetch(operationId, normalizedUrl, settings)
      .then((result) => {
        if (this.activeHiddenOperationId === operationId) {
          this.activeHiddenOperationId = null;
        }

        for (const visibleRequestId of Array.from(operation.visibleRequestIds)) {
          if (visibleRequestId !== operationId) {
            const stillAttached =
              this.visibleRequestToOperation.get(visibleRequestId) === operation.id;
            if (stillAttached) {
              this.emitLifecycle(
                visibleRequestId,
                operation.normalizedUrl,
                operation.logPath,
                toLifecycleState(result)
              );
            }
            this.visibleRequestToOperation.delete(visibleRequestId);
          } else if (!operation.hiddenOwner) {
            this.visibleRequestToOperation.delete(visibleRequestId);
          }
        }

        const owner = this.cache.get(cacheKey);
        if (
          this.disposed ||
          owner?.state !== 'inflight' ||
          owner.operation !== operation ||
          (!result.ok && result.error.code === 'CANCELLED')
        ) {
          if (operation.logOwnedByCache) {
            removeFile(operation.logPath);
          }

          const currentEntry = this.cache.get(cacheKey);
          if (currentEntry?.state === 'inflight' && currentEntry.operation.id === operation.id) {
            this.cache.delete(cacheKey);
          }
          return result;
        }

        const logPath = existsSync(operation.logPath) ? operation.logPath : undefined;
        const settledEntry: SettledCacheEntry = {
          state: result.ok ? 'succeeded' : 'failed',
          normalizedUrl,
          result,
          logPath,
          logOwnedByCache: operation.logOwnedByCache
        };
        this.cache.set(cacheKey, settledEntry);
        this.registerSettledCacheEntry(cacheKey, settledEntry);
        return result;
      })
      .finally(() => {
        if (this.operations.get(operationId) === operation) this.operations.delete(operationId);
      });

    return operation;
  }

  private onClipboardTextChanged(text: string): void {
    const settings = this.getSettings();
    // Automatic actions may issue a network request. Never expand bare words
    // or filenames to web addresses without an explicit user paste.
    const candidateUrl = extractFirstValidUrlFromText(text, true);
    if (settings.autoPasteLinks && candidateUrl) this.onCopiedLink?.(candidateUrl);
    if (!settings.clipboardPrefetchEnabled) {
      if (this.clipboardDebounceTimer) {
        clearTimeout(this.clipboardDebounceTimer);
        this.clipboardDebounceTimer = null;
      }
      this.pendingClipboardUrl = null;
      return;
    }

    if (!candidateUrl) {
      this.pendingClipboardUrl = null;
      if (this.clipboardDebounceTimer) {
        clearTimeout(this.clipboardDebounceTimer);
        this.clipboardDebounceTimer = null;
      }
      return;
    }

    this.pendingClipboardUrl = candidateUrl;
    if (this.clipboardDebounceTimer) {
      clearTimeout(this.clipboardDebounceTimer);
    }

    this.clipboardDebounceTimer = setTimeout(() => {
      this.clipboardDebounceTimer = null;
      const latestSettings = this.getSettings();
      if (!latestSettings.clipboardPrefetchEnabled || this.pendingClipboardUrl == null) {
        return;
      }

      const pendingUrl = this.pendingClipboardUrl;
      this.pendingClipboardUrl = null;
      void this.prefetchFromClipboard(pendingUrl, latestSettings);
    }, this.prefetchDebounceMs);
  }

  private async prefetchFromClipboard(inputUrl: string, settings: AppSettings): Promise<void> {
    // Enumerating a whole collection should require opening the link in the app.
    if (classifyVideoUrl(inputUrl) === 'playlist') return;
    const prepared = this.prepareUrl(inputUrl, settings);
    if (!prepared.ok) {
      return;
    }

    const { cacheKey, normalizedUrl, localFailure } = prepared;
    if (this.cache.has(cacheKey)) {
      return;
    }

    const activeHiddenOperation =
      this.activeHiddenOperationId != null
        ? this.operations.get(this.activeHiddenOperationId)
        : null;
    if (activeHiddenOperation && activeHiddenOperation.cacheKey !== cacheKey) {
      if (activeHiddenOperation.hiddenOwner && !activeHiddenOperation.visibleAdopted) {
        this.metadataService.cancel(activeHiddenOperation.id);
        if (activeHiddenOperation.logOwnedByCache) {
          removeFile(activeHiddenOperation.logPath);
        }
        this.cache.delete(activeHiddenOperation.cacheKey);
        this.activeHiddenOperationId = null;
      } else {
        return;
      }
    }

    if (localFailure) {
      const settledEntry: SettledCacheEntry = {
        state: 'failed',
        normalizedUrl,
        result: {
          ok: false,
          error: localFailure
        },
        logOwnedByCache: false
      };
      this.cache.set(cacheKey, settledEntry);
      this.registerSettledCacheEntry(cacheKey, settledEntry);
      return;
    }

    const operation = this.startOperation(randomUUID(), normalizedUrl, settings, cacheKey, {
      hiddenOwner: true,
      logOwnedByCache: true
    });
    void operation.promise;
  }

  private emitLifecycle(
    requestId: string,
    url: string,
    logPath: string,
    state: MetadataFetchLifecycleEvent['state']
  ): void {
    const event: MetadataFetchLifecycleEvent = {
      requestId,
      url,
      logPath,
      state,
      timestamp: now()
    };
    broadcast(IPC_CHANNELS.video.fetchLifecycle, event);
  }

  private getCacheBudgetEntryId(cacheKey: string): string {
    return `metadataPrefetch:${cacheKey}`;
  }

  private getSettledEntrySize(entry: SettledCacheEntry): number {
    let sizeBytes = getSerializedResultSize(entry.result);
    if (entry.logOwnedByCache) {
      sizeBytes += getFileSize(entry.logPath);
    }
    return sizeBytes;
  }

  private registerSettledCacheEntry(cacheKey: string, entry: SettledCacheEntry): void {
    this.cacheBudgetCoordinator?.upsertEntry({
      id: this.getCacheBudgetEntryId(cacheKey),
      kind: 'metadataPrefetch',
      sizeBytes: this.getSettledEntrySize(entry),
      evict: () => {
        const currentEntry = this.cache.get(cacheKey);
        if (currentEntry?.state === 'inflight') {
          return;
        }

        if (currentEntry) {
          this.deleteSettledCacheEntry(cacheKey, currentEntry);
        }
      }
    });
  }

  private deleteSettledCacheEntry(cacheKey: string, entry: SettledCacheEntry): void {
    if (entry.logOwnedByCache) {
      removeFile(entry.logPath);
    }
    this.cache.delete(cacheKey);
    this.cacheBudgetCoordinator?.removeEntry(this.getCacheBudgetEntryId(cacheKey));
  }
}
