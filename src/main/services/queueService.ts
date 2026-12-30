import { broadcast } from '../ipc/broadcast';
import { savedSettings, savedMetadata } from './savedMedia';
import { needsPreviewHeaderCleanup } from './previewHeaders';
import { withCookieConsent } from './cookieConsent';
import { app, type WebContents } from 'electron';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { IPC_CHANNELS } from '../../shared/ipc';
import { mergeExportSettings } from '../../shared/defaults';
import { resolveVideoSelection } from '../../shared/sourceFormats';
import type {
  AppSettings,
  DownloadHistoryEntry,
  DownloadProgress,
  IpcError,
  IpcResult,
  QueueAddPlaylistRequest,
  QueueAddPlaylistResult,
  QueueAddRequest,
  QueueBulkRequest,
  QueueExportSettingsUpdateRequest,
  QueueItem,
  QueueMoveManyRequest,
  QueueMoveRequest,
  QueueProgressEvent,
  QueueReorderRequest,
  QueueSnapshot
} from '../../shared/types';
import { DownloadService } from './downloadService';
import { HistoryService } from './historyService';
import { buildPlaylistItems } from './playlistQueue';
import type { VideoMetadataCoordinator } from './videoMetadataCoordinator';
import { movePendingItem, movePendingItems, removeManyQueueItems } from '../../shared/queueModel';
import { errorMessage, fail, ok } from '../utils/ipcResult';
import { BufferedJsonFile, loadJsonFileState } from '../utils/jsonFileState';

const QUEUE_FILE = 'queue.json';

type QueueOptions = {
  getSettings?: () => AppSettings;
  onProgress?: (item: QueueItem, progress: DownloadProgress) => void;
  onActivityChange?: (count: number) => void;
};

type QueueOperation = {
  done?: Promise<void>;
  resolvingRequestId?: string;
  stop?: 'pause' | 'cancel' | 'skip';
};

type LoadedQueueItems = {
  items: QueueItem[];
  needsRewrite: boolean;
  discardedInvalid?: boolean;
};

const QUEUE_STATUSES = new Set<QueueItem['status']>([
  'pending',
  'active',
  'paused',
  'completed',
  'failed',
  'cancelled'
]);

function now(): string {
  return new Date().toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null && !Array.isArray(value);
}

function createQueueSnapshotItem(item: QueueItem): QueueItem {
  const snapshotItem = { ...item };
  delete snapshotItem.progress;
  return snapshotItem;
}

// Older fetched history records kept their log only on the history row.
function withFetchLog(
  metadata: QueueItem['metadata'],
  entry?: DownloadHistoryEntry
): QueueItem['metadata'] {
  return !metadata.fetchLogPath && entry?.status === 'fetched' && entry.logPath
    ? { ...metadata, fetchLogPath: entry.logPath }
    : metadata;
}

function deserializeItems(value: unknown, removeCompleted: boolean): LoadedQueueItems {
  if (!Array.isArray(value)) {
    return { items: [], needsRewrite: true, discardedInvalid: true };
  }

  let needsRewrite = false;
  let discardedInvalid = false;
  const items: QueueItem[] = [];

  const ids = new Set<string>();
  for (const item of value) {
    if (!(isRecord(item) && typeof item.id === 'string' && isRecord(item.metadata))) {
      discardedInvalid = true;
      continue;
    }

    const status = QUEUE_STATUSES.has(item.status as QueueItem['status'])
      ? (item.status as QueueItem['status'])
      : 'paused';
    const metadata = savedMetadata(item.metadata, item.id);
    if (!metadata || !item.id || ids.has(item.id)) {
      discardedInvalid = true;
      continue;
    }
    ids.add(item.id);
    const exportSettings = mergeExportSettings(item.exportSettings);
    const hadRuntimeProgress = item.progress != null;

    if (status !== item.status || hadRuntimeProgress || needsPreviewHeaderCleanup(item.metadata)) {
      needsRewrite = true;
    }

    if ((removeCompleted && status === 'completed') || status === 'cancelled') {
      needsRewrite = true;
      continue;
    }

    const normalizedStatus = status === 'active' ? 'paused' : status;
    if (normalizedStatus !== status) {
      needsRewrite = true;
    }

    if (JSON.stringify(exportSettings) !== JSON.stringify(item.exportSettings ?? null)) {
      needsRewrite = true;
    }

    items.push({
      id: item.id,
      playlistRequestId:
        typeof item.playlistRequestId === 'string' ? item.playlistRequestId : undefined,
      metadata,
      exportSettings,
      settings: savedSettings(item.settings),
      status: normalizedStatus,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : now(),
      progress: undefined,
      updatedAt:
        normalizedStatus !== status
          ? now()
          : typeof item.updatedAt === 'string'
            ? item.updatedAt
            : typeof item.createdAt === 'string'
              ? item.createdAt
              : now(),
      outputPath: typeof item.outputPath === 'string' ? item.outputPath : undefined,
      requestedOutputPath:
        typeof item.requestedOutputPath === 'string' ? item.requestedOutputPath : undefined,
      logPath: typeof item.logPath === 'string' ? item.logPath : undefined,
      error: typeof item.error === 'string' ? item.error : undefined,
      historyEntryId: typeof item.historyEntryId === 'string' ? item.historyEntryId : undefined
    });
  }

  return { items, needsRewrite, discardedInvalid };
}

function loadItems(
  filePath: string,
  removeCompleted: boolean
): ReturnType<typeof loadJsonFileState<LoadedQueueItems>> {
  return loadJsonFileState<LoadedQueueItems>(filePath, {
    createFallback: () => ({ items: [], needsRewrite: false }),
    preserveOriginal: (loaded) => !!loaded.discardedInvalid,
    deserialize: (value) => deserializeItems(value, removeCompleted)
  });
}

export class QueueService {
  private items: QueueItem[];
  private paused = true;
  private readonly operations = new Map<string, QueueOperation>();
  // Completed rows can disappear and retries can start the same row more than once.
  private readonly startedInRun = new Set<string>();
  private idleSnapshotDeferred = false;
  private terminalWrite?: Promise<void>;
  private readonly terminals: QueueProgressEvent[] = [];
  private pendingStartSnapshot?: Promise<void>;
  private reportedActivityCount = 0;
  private activeWebContents: WebContents | null = null;
  private readonly persistence: BufferedJsonFile<QueueItem[]>;

  constructor(
    private readonly downloadService: DownloadService,
    private readonly historyService: HistoryService,
    private readonly filePath: string = join(app.getPath('userData'), QUEUE_FILE),
    private readonly metadataCoordinator?: Pick<
      VideoMetadataCoordinator,
      'fetch' | 'cancel' | 'playlistBrowser'
    >,
    private readonly options: QueueOptions = {}
  ) {
    const loaded = loadItems(filePath, options.getSettings?.().removeCompletedItems ?? true);
    this.items = loaded.value.items;
    for (const item of this.items) {
      if (!item.metadata.fetchLogPath && item.historyEntryId) {
        item.metadata = withFetchLog(item.metadata, historyService.find(item.historyEntryId));
      }
    }
    this.persistence = new BufferedJsonFile(this.filePath, {
      getValue: () => this.items.map((item) => createQueueSnapshotItem(item)),
      serialize: (items) => JSON.stringify(items) + '\n'
    });

    if (loaded.needsRewrite || loaded.wasMissing || loaded.value.needsRewrite) {
      this.persistence.flushInBackground();
    }
  }

  attach(sender: WebContents): QueueSnapshot {
    if (this.activeWebContents?.isDestroyed()) this.activeWebContents = sender;
    // A replacement renderer missed the live deltas. Seed its progress once,
    // without storing it on disk or adding it to every structural broadcast.
    const snapshot = this.getSnapshot();
    for (const item of this.items) {
      if (item.status === 'active' && item.progress) {
        snapshot.progressById ??= {};
        snapshot.progressById[item.id] = item.progress;
      }
    }
    return snapshot;
  }

  getSnapshot(): QueueSnapshot {
    const activeItemId = this.items.find((item) => item.status === 'active')?.id;
    const position = this.startedInRun.size;
    let run: QueueSnapshot['run'];
    if (activeItemId && position) {
      const waiting = this.items.filter(
        (item) => item.status === 'pending' && !this.startedInRun.has(item.id)
      ).length;
      run = { position, total: position + waiting };
    }
    return {
      items: this.items.map((item) => createQueueSnapshotItem(item)),
      activeItemId,
      ...(run && { run }),
      paused: this.paused
    };
  }

  hasActiveItem(): boolean {
    return this.operations.size > 0;
  }

  applySettings(): void {
    const before = this.items.length;
    this.pruneTerminalItems();
    if (this.items.length !== before) this.schedulePersistAndBroadcast();
    if (this.hasActiveItem()) this.startNext();
  }

  private enqueue(items: QueueItem[]): void {
    if (this.options.getSettings?.().newItemsPosition === 'top') {
      // Keep active transfers in place and preserve playlist order.
      const index = this.items.findIndex((item) => item.status !== 'active');
      const at = index < 0 ? this.items.length : index;
      this.items = this.items.slice(0, at).concat(items, this.items.slice(at));
    } else {
      this.items = this.items.concat(items);
    }
    this.schedulePersistAndBroadcast();
    if (this.hasActiveItem()) this.startNext();
  }

  async add(request: QueueAddRequest): Promise<IpcResult<QueueSnapshot>> {
    if (request.metadata.playlist)
      return fail('VALIDATION_ERROR', 'Select playlist entries to queue.');
    const requestedOutputPath = this.resolveRequestedOutputPath(request);
    const reusableHistoryEntry = this.historyService.findReusableFetchedByRequestId?.(
      request.metadata.requestId
    );
    const timestamp = now();
    const item: QueueItem = {
      id: randomUUID(),
      metadata: withFetchLog(request.metadata, reusableHistoryEntry),
      exportSettings: mergeExportSettings(request.exportSettings),
      settings: request.settings,
      requestedOutputPath,
      historyEntryId: reusableHistoryEntry?.id,
      status: 'pending',
      createdAt: timestamp,
      updatedAt: timestamp
    };

    this.enqueue([item]);
    return ok(this.getSnapshot());
  }

  addPlaylist(request: QueueAddPlaylistRequest): IpcResult<QueueAddPlaylistResult> {
    // The renderer supplies today's settings even for a playlist opened from
    // history. A missing or expired source cannot grant new cookie access.
    const { requestId } = request.metadata;
    const originalBrowser =
      this.historyService.findPlaylistByRequestId(requestId)?.settings.cookiesBrowser ??
      this.metadataCoordinator?.playlistBrowser(requestId) ??
      'none';
    const settings = withCookieConsent(
      request.settings,
      this.options.getSettings?.() ?? request.settings,
      originalBrowser
    );
    const result = buildPlaylistItems({ ...request, settings }, this.items);
    if (!result.ok) return result;
    const added = result.data.length;
    if (added) this.enqueue(result.data);
    return ok({ added, skipped: request.indices.length - added, snapshot: this.getSnapshot() });
  }

  addFromHistory(entry: DownloadHistoryEntry): IpcResult<QueueSnapshot> {
    if (entry.metadata.playlist)
      return fail('VALIDATION_ERROR', 'Select playlist entries to queue.');
    const timestamp = now();
    this.enqueue([
      {
        id: randomUUID(),
        metadata: withFetchLog(entry.metadata, entry),
        exportSettings: mergeExportSettings(entry.exportSettings),
        settings: entry.settings,
        requestedOutputPath: entry.exportSettings.savePath,
        historyEntryId: entry.status === 'fetched' ? entry.id : undefined,
        status: 'pending',
        createdAt: timestamp,
        updatedAt: timestamp
      }
    ]);
    return ok(this.getSnapshot());
  }

  start(sender: WebContents): IpcResult<QueueSnapshot> {
    this.activeWebContents = sender;
    this.paused = false;
    this.startNext(true);
    return ok(this.getSnapshot());
  }

  resume(sender: WebContents): IpcResult<QueueSnapshot> {
    this.activeWebContents = sender;
    this.paused = false;
    const timestamp = now();
    this.items = this.items.map((item) =>
      item.status === 'paused' ? { ...item, status: 'pending', updatedAt: timestamp } : item
    );
    this.persistence.scheduleWrite();
    this.startNext(true);
    return ok(this.getSnapshot());
  }

  pause(): IpcResult<QueueSnapshot> {
    this.paused = true;
    for (const id of this.operations.keys()) this.stopOperation(id, 'pause');
    this.broadcastSnapshot();
    return ok(this.getSnapshot());
  }

  cancelActive(expectedIds?: string[]): IpcResult<QueueSnapshot> {
    // An item may finish and a new transfer start while confirmation is open.
    if (expectedIds !== undefined) {
      const expected = new Set(expectedIds);
      const active = this.items.filter((item) => item.status === 'active');
      if (
        !expected.size ||
        expected.size !== active.length ||
        active.some(({ id }) => !expected.has(id))
      ) {
        return ok(this.getSnapshot());
      }
    }
    this.paused = true;
    for (const id of this.operations.keys()) this.stopOperation(id, 'cancel');
    this.broadcastSnapshot();
    return ok(this.getSnapshot());
  }

  skipActive(itemId?: string): IpcResult<QueueSnapshot> {
    const id = itemId ?? this.items.find((item) => item.status === 'active')?.id;
    if (id) this.stopOperation(id, 'skip');
    this.broadcastSnapshot();
    return ok(this.getSnapshot());
  }

  remove(itemId: string): IpcResult<QueueSnapshot> {
    const item = this.items.find((candidate) => candidate.id === itemId);
    if (item?.status === 'active') {
      return fail('BUSY', 'The active queue item cannot be removed.');
    }

    this.items = this.items.filter((candidate) => candidate.id !== itemId);
    this.schedulePersistAndBroadcast();
    return ok(this.getSnapshot());
  }

  removeMany(request: QueueBulkRequest): IpcResult<QueueSnapshot> {
    this.items = removeManyQueueItems(this.items, request.itemIds);
    this.schedulePersistAndBroadcast();
    return ok(this.getSnapshot());
  }

  async retry(itemId: string): Promise<IpcResult<QueueSnapshot>> {
    const item = this.items.find((candidate) => candidate.id === itemId);
    if (!item || !['failed', 'cancelled', 'paused'].includes(item.status)) {
      return ok(this.getSnapshot());
    }

    Object.assign(item, {
      status: 'pending' as const,
      progress: undefined,
      error: undefined,
      logPath: undefined,
      outputPath: undefined,
      updatedAt: now()
    });
    this.emitQueueProgress(item.id, undefined, undefined, true);
    await this.flushPersistAndBroadcast();
    if (this.hasActiveItem()) this.startNext();
    return ok(this.getSnapshot());
  }

  reorder(request: QueueReorderRequest): IpcResult<QueueSnapshot> {
    const index = this.items.findIndex((item) => item.id === request.itemId);
    if (index < 0 || this.items[index].status !== 'pending') {
      return fail('VALIDATION_ERROR', 'Only pending queue items can be reordered.');
    }

    const nextIndex = request.direction === 'up' ? index - 1 : index + 1;
    if (
      nextIndex < 0 ||
      nextIndex >= this.items.length ||
      this.items[nextIndex].status !== 'pending'
    ) {
      return ok(this.getSnapshot());
    }

    const nextItems = [...this.items];
    const [item] = nextItems.splice(index, 1);
    nextItems.splice(nextIndex, 0, item);
    this.items = nextItems;
    this.schedulePersistAndBroadcast();
    return ok(this.getSnapshot());
  }

  move(request: QueueMoveRequest): IpcResult<QueueSnapshot> {
    const movedItems = movePendingItem(this.items, request.itemId, request.targetIndex);
    if (!movedItems) {
      return fail(
        'VALIDATION_ERROR',
        'Only pending queue items can be moved within pending items.'
      );
    }

    this.items = movedItems;
    this.schedulePersistAndBroadcast();
    return ok(this.getSnapshot());
  }

  moveMany(request: QueueMoveManyRequest): IpcResult<QueueSnapshot> {
    const movedItems = movePendingItems(this.items, request.itemIds, request.targetIndex);
    if (!movedItems) {
      return fail(
        'VALIDATION_ERROR',
        'Only pending queue items can be moved within pending items.'
      );
    }

    this.items = movedItems;
    this.schedulePersistAndBroadcast();
    return ok(this.getSnapshot());
  }

  updateExportSettings(
    request: QueueExportSettingsUpdateRequest
  ): IpcResult<QueueItem['exportSettings']> {
    const item = this.items.find((candidate) => candidate.id === request.itemId);
    if (!item) {
      return fail('NOT_FOUND', 'Queue item not found.');
    }

    if (!['pending', 'paused', 'failed', 'cancelled'].includes(item.status)) {
      return fail('VALIDATION_ERROR', 'Export settings can only be edited before retrying.');
    }

    item.exportSettings = mergeExportSettings(request.exportSettings);
    item.requestedOutputPath = item.exportSettings.savePath;
    item.updatedAt = now();
    // Acknowledge only the edited fields. The sole renderer already has the row.
    this.persistence.scheduleWrite();
    return ok(item.exportSettings);
  }

  clear(): IpcResult<QueueSnapshot> {
    this.items = this.items.filter((item) => item.status === 'active');
    this.schedulePersistAndBroadcast();
    return ok(this.getSnapshot());
  }

  async stopAndWait(): Promise<void> {
    this.paused = true;
    for (const id of this.operations.keys()) this.stopOperation(id, 'pause');
    await Promise.allSettled(Array.from(this.operations.values(), (operation) => operation.done));
    this.activeWebContents = null;
  }

  async dispose(): Promise<void> {
    this.paused = true;
    for (const id of this.operations.keys()) this.stopOperation(id, 'pause');
    await this.persistence.flushPendingOnDispose();
  }

  private stopOperation(id: string, reason: NonNullable<QueueOperation['stop']>): void {
    const operation = this.operations.get(id);
    if (!operation || operation.stop) return;
    operation.stop = reason;
    if (operation.resolvingRequestId)
      this.metadataCoordinator?.cancel(operation.resolvingRequestId);
    else this.downloadService.cancel(id);
  }

  private async resolvePlaylistItem(
    item: QueueItem,
    operation: QueueOperation
  ): Promise<IpcError | undefined> {
    if (!this.metadataCoordinator)
      return { code: 'UNKNOWN', message: 'Unable to load playlist item.' };

    operation.resolvingRequestId = randomUUID();
    try {
      const { result, logPath } = await this.metadataCoordinator.fetch({
        requestId: operation.resolvingRequestId,
        url: item.metadata.url,
        settings: item.settings,
        allowPlaylist: false,
        forceRefresh: !!item.historyEntryId
      });
      if (operation.stop) {
        return { code: 'CANCELLED', message: 'Cancelled.', details: logPath };
      }
      // Fetch error details may contain stderr. Queue failures expect a file path here.
      if (!result.ok) return { ...result.error, details: logPath };
      if (result.data.playlist) {
        return {
          code: 'UNSUPPORTED_URL',
          message: 'Nested playlists are not supported.',
          details: logPath
        };
      }
      item.metadata = {
        ...result.data,
        playlistTitle: item.metadata.playlistTitle ?? result.data.playlistTitle,
        playlistIndex: item.metadata.playlistIndex ?? result.data.playlistIndex,
        fetchLogPath: logPath
      };
      item.exportSettings = {
        ...item.exportSettings,
        ...resolveVideoSelection(item.metadata, item.exportSettings)
      };
      return undefined;
    } catch (cause) {
      return { code: 'PROCESS_FAILED', message: errorMessage(cause) };
    } finally {
      operation.resolvingRequestId = undefined;
    }
  }

  private startNext(immediate = false): void {
    const sender = this.activeWebContents;
    if (this.paused || !sender) return;
    // The queue belongs to the main process. A closed window only stops
    // receiving progress. Keep scheduling and rebind on the next queue read.

    const limit = this.options.getSettings?.().simultaneousDownloads ?? 1;
    let started = false;
    while (this.operations.size < limit) {
      const item = this.items.find(
        (candidate) => candidate.status === 'pending' && !this.operations.has(candidate.id)
      );
      if (!item) break;

      started = true;
      const operation: QueueOperation = {};
      this.operations.set(item.id, operation);
      if (this.options.getSettings) this.startedInRun.add(item.id);
      this.reportActivity();
      operation.done = this.runItem(item, sender, operation)
        .catch((error) => {
          // A failed queue/history write must not strand the worker slot.
          const interrupted = item.status === 'active';
          if (interrupted) {
            item.status = 'failed';
            item.error = errorMessage(error);
            item.updatedAt = now();
          }
          if (interrupted || this.options.getSettings) this.broadcastSnapshot();
          this.persistence.scheduleWrite();
          console.error('Queue item failed. Pending changes will be retried.');
        })
        .finally(() => {
          this.operations.delete(item.id);
          this.startNext();
          if (!this.operations.size) {
            if (this.idleSnapshotDeferred) this.broadcastSnapshot();
            if (operation.stop !== 'pause') this.startedInRun.clear();
          }
          this.reportActivity();
        });
    }
    // One snapshot for the workers launched by the same scheduling pass.
    // Explicit Start/Resume still publish before returning the IPC response.
    if (immediate) this.broadcastSnapshot();
    else if (started)
      this.pendingStartSnapshot ??= Promise.resolve().then(() => {
        this.pendingStartSnapshot = undefined;
        this.broadcastSnapshot();
      });
  }

  private reportActivity(): void {
    if (this.reportedActivityCount === this.operations.size) return;
    this.reportedActivityCount = this.operations.size;
    this.options.onActivityChange?.(this.reportedActivityCount);
  }

  private async runItem(
    item: QueueItem,
    sender: WebContents,
    operation: QueueOperation
  ): Promise<void> {
    item.status = 'active';
    item.progress = undefined;
    item.error = undefined;
    item.updatedAt = now();
    // Output choices belong to the queued item. Runtime limits apply when a transfer starts.
    const settings = this.options.getSettings?.();
    if (settings) {
      item.settings = {
        ...withCookieConsent(item.settings, settings),
        speedLimitMbps: settings.speedLimitMbps,
        retryFailedDownloads: settings.retryFailedDownloads,
        gpuVideoEncoding: settings.gpuVideoEncoding
      };
    }
    let metadataError: IpcError | undefined;
    const needsMetadata = !!item.metadata.playlistEntry;
    this.persistence.scheduleWrite();
    if (needsMetadata) {
      metadataError = await this.resolvePlaylistItem(item, operation);
    }
    const historyEntry = this.historyService.addStarted({ ...item, status: 'active' });
    item.historyEntryId = historyEntry.id;
    item.updatedAt = now();
    if (needsMetadata) this.schedulePersistAndBroadcast();

    const decorateProgress = (progress: DownloadProgress): DownloadProgress => {
      const currentIndex = this.items.findIndex((candidate) => candidate.id === item.id);
      return {
        ...progress,
        queuedItemId: item.id,
        queueIndex: currentIndex >= 0 ? currentIndex + 1 : undefined,
        queueTotal: this.items.length
      };
    };

    let result: IpcResult<DownloadProgress>;
    try {
      result = metadataError
        ? { ok: false, error: metadataError }
        : await this.downloadService.start(
            sender,
            {
              metadata: item.metadata,
              exportSettings: item.exportSettings,
              settings: this.options.getSettings
                ? withCookieConsent(item.settings, this.options.getSettings())
                : item.settings,
              outputPath: item.requestedOutputPath
            },
            {
              queueItemId: item.id,
              suppressNotification: !!this.options.onProgress,
              decorateProgress,
              onProgress: (progress) => this.handleProgress(item.id, progress)
            }
          );
    } catch (cause) {
      result = fail('PROCESS_FAILED', errorMessage(cause));
    }

    const logPath = result.ok ? result.data.logPath : result.error.details;
    item.progress = undefined;
    item.logPath = logPath;
    item.updatedAt = now();

    let final: DownloadProgress;
    if (result.ok) {
      item.status = 'completed';
      item.outputPath = result.data.outputPath;
      final = decorateProgress(result.data);
      this.options.onProgress?.(item, final);
      await this.historyService.update(historyEntry.id, 'completed', {
        outputPath: result.data.outputPath,
        logPath
      });
    } else {
      const pausing = operation.stop === 'pause';
      const cancelled = !!operation.stop || result.error.code === 'CANCELLED';
      const status = cancelled ? 'cancelled' : 'failed';
      const message = pausing ? 'Paused.' : operation.stop ? 'Cancelled.' : result.error.message;
      item.status = pausing ? (this.paused ? 'paused' : 'pending') : status;
      if (!cancelled) item.error = message;
      final = decorateProgress({
        stage: status,
        stageLabel: cancelled ? 'Cancelled' : 'Failed',
        message,
        logPath
      });
      this.options.onProgress?.(item, final);
      await this.historyService.update(historyEntry.id, status, { error: message, logPath });
    }
    // Jobs can settle together after the same history flush. Publish their
    // final state once before clearing progress. Each slot still waits for
    // the atomic queue replacement before starting any new work.
    this.terminals.push({
      itemId: item.id,
      progress: final,
      logPath,
      updatedAt: now(),
      cleared: true
    });
    this.terminalWrite ??= Promise.resolve().then(() => {
      this.terminalWrite = undefined;
      const settled = this.terminals.splice(0);
      this.pruneTerminalItems();
      this.broadcastSnapshot();
      for (const event of settled) this.sendQueueProgress(event);
      return this.persistence.flushNow();
    });
    await this.terminalWrite;
  }

  private handleProgress(itemId: string, progress: DownloadProgress): void {
    // The queue publishes one terminal delta after applying the job result to
    // history and the queue. Forwarding the engine's early result duplicates it.
    if (progress.stage !== 'downloading' && progress.stage !== 'processing') return;
    const item = this.items.find((candidate) => candidate.id === itemId);
    if (!item) {
      return;
    }

    item.progress = progress;
    item.logPath = progress.logPath ?? item.logPath;
    item.updatedAt = now();
    this.emitQueueProgress(item.id, progress, item.logPath, false);
    this.options.onProgress?.(item, progress);
  }

  private pruneTerminalItems(): void {
    const removeCompleted = this.options.getSettings?.().removeCompletedItems ?? true;
    this.items = this.items.filter(
      (item) => (!removeCompleted || item.status !== 'completed') && item.status !== 'cancelled'
    );
  }

  private emitQueueProgress(
    itemId: string,
    progress: DownloadProgress | undefined,
    logPath: string | undefined,
    cleared: boolean
  ): void {
    const event: QueueProgressEvent = {
      itemId,
      progress,
      logPath,
      updatedAt: now(),
      cleared
    };

    this.sendQueueProgress(event);
  }

  private sendQueueProgress(event: QueueProgressEvent): void {
    broadcast(IPC_CHANNELS.queue.progress, event);
  }

  private resolveRequestedOutputPath(request: QueueAddRequest): string | undefined {
    return request.outputPath ?? request.exportSettings.savePath;
  }

  private schedulePersistAndBroadcast(): void {
    this.persistence.scheduleWrite();
    this.broadcastSnapshot();
  }

  private async flushPersistAndBroadcast(): Promise<void> {
    this.broadcastSnapshot();
    await this.persistence.flushNow();
  }

  private broadcastSnapshot(): void {
    const snapshot = this.getSnapshot();
    // A worker releases its slot after flushing the queue. Let its replacement
    // publish the next snapshot so the Download button stays busy through handoff.
    this.idleSnapshotDeferred = false;
    if (this.startedInRun.size && !snapshot.activeItemId) {
      const pending = snapshot.items.some((item) => item.status === 'pending');
      if (pending && !snapshot.paused && this.hasActiveItem()) {
        this.idleSnapshotDeferred = true;
        return;
      }
      if (!pending && !snapshot.items.some((item) => item.status === 'paused')) {
        this.startedInRun.clear();
      }
    }
    broadcast(IPC_CHANNELS.queue.snapshot, snapshot);
  }
}
