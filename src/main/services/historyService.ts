import { savedSettings, savedMetadata } from './savedMedia';
import { withCookieConsent } from './cookieConsent';
import { app, clipboard, shell, type WebContents, webContents } from 'electron';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { stat } from 'fs/promises';
import { join } from 'path';
import type {
  DownloadHistoryEntry,
  DownloadProgress,
  HistoryChangedEvent,
  HistoryListRequest,
  HistoryListResult,
  HistoryVisibility,
  DownloadHistoryStatus,
  ExportSettings,
  IpcResult,
  QueueItem,
  RecordFetchHistoryRequest
} from '../../shared/types';
import { IPC_CHANNELS } from '../../shared/ipc';
import { mergeExportSettings } from '../../shared/defaults';
import {
  canStartHistoryDirectDownload,
  isHistoryEntryEditable,
  isHistoryEntryVisible
} from '../../shared/historyEntryCapabilities';
import { BufferedJsonFile, loadJsonFileState } from '../utils/jsonFileState';
import { fail, ok } from '../utils/ipcResult';
import type { DownloadService } from './downloadService';

const HISTORY_FILE = 'history.json';

const HISTORY_STATUSES = new Set<DownloadHistoryEntry['status']>([
  'fetched',
  'fetch_failed',
  'started',
  'completed',
  'failed',
  'cancelled'
]);

type LoadedHistoryEntries = {
  entries: DownloadHistoryEntry[];
  needsRewrite: boolean;
  discardedInvalid?: boolean;
};

function now(): string {
  return new Date().toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null && !Array.isArray(value);
}

function deserializeEntries(value: unknown): LoadedHistoryEntries {
  if (!Array.isArray(value)) {
    return { entries: [], needsRewrite: true, discardedInvalid: true };
  }

  let needsRewrite = false;
  let discardedInvalid = false;
  const entries: DownloadHistoryEntry[] = [];

  const ids = new Set<string>();
  for (const entry of value) {
    if (!(isRecord(entry) && typeof entry.id === 'string' && isRecord(entry.metadata))) {
      discardedInvalid = true;
      continue;
    }

    const metadata = savedMetadata(entry.metadata, entry.id);
    if (!metadata || !entry.id || ids.has(entry.id)) {
      discardedInvalid = true;
      continue;
    }
    ids.add(entry.id);
    const exportSettings = mergeExportSettings(entry.exportSettings);
    if (JSON.stringify(exportSettings) !== JSON.stringify(entry.exportSettings ?? null)) {
      needsRewrite = true;
    }

    if (
      entry.status === 'started' ||
      !HISTORY_STATUSES.has(entry.status as DownloadHistoryEntry['status'])
    ) {
      needsRewrite = true;
    }

    entries.push({
      id: entry.id,
      queueItemId: typeof entry.queueItemId === 'string' ? entry.queueItemId : undefined,
      metadata,
      exportSettings,
      settings: savedSettings(entry.settings),
      status:
        entry.status === 'started'
          ? 'cancelled'
          : HISTORY_STATUSES.has(entry.status as DownloadHistoryEntry['status'])
            ? (entry.status as DownloadHistoryEntry['status'])
            : 'failed',
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : now(),
      updatedAt:
        typeof entry.updatedAt === 'string'
          ? entry.updatedAt
          : typeof entry.createdAt === 'string'
            ? entry.createdAt
            : now(),
      outputPath: typeof entry.outputPath === 'string' ? entry.outputPath : undefined,
      logPath: typeof entry.logPath === 'string' ? entry.logPath : undefined,
      error: typeof entry.error === 'string' ? entry.error : undefined
    });
  }

  return { entries, needsRewrite, discardedInvalid };
}

function loadEntries(filePath: string): ReturnType<typeof loadJsonFileState<LoadedHistoryEntries>> {
  return loadJsonFileState<LoadedHistoryEntries>(filePath, {
    createFallback: () => ({ entries: [], needsRewrite: false }),
    preserveOriginal: (loaded) => !!loaded.discardedInvalid,
    deserialize: deserializeEntries
  });
}

export class HistoryService {
  private entries: DownloadHistoryEntry[];
  private readonly persistence: BufferedJsonFile<DownloadHistoryEntry[]>;

  constructor(
    private readonly filePath: string = join(app.getPath('userData'), HISTORY_FILE),
    private readonly getHistoryLimitItems: () => number = () => Number.POSITIVE_INFINITY,
    readonly getVisibility?: () => HistoryVisibility | undefined,
    private readonly canRecord: () => boolean = () => true
  ) {
    const loaded = loadEntries(filePath);
    this.entries = loaded.value.entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    this.persistence = new BufferedJsonFile(this.filePath, {
      getValue: () => this.entries
    });

    if (loaded.needsRewrite || loaded.wasMissing || loaded.value.needsRewrite) {
      this.persistence.flushInBackground();
    }
  }

  get(): DownloadHistoryEntry[] {
    return [...this.entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private visibleEntries(entries: DownloadHistoryEntry[]): DownloadHistoryEntry[] {
    const visibility = this.getVisibility?.();
    if (!visibility || Object.values(visibility).every(Boolean)) return entries;
    return entries.filter((entry) => isHistoryEntryVisible(entry.status, visibility));
  }

  refreshVisibility(): void {
    this.broadcast(true);
  }

  list(request: HistoryListRequest): HistoryListResult {
    const offset = Math.max(0, Math.trunc(request.offset));
    const limit = Math.max(0, Math.trunc(request.limit));
    const entries = this.visibleEntries(this.entries);
    const page = entries.slice(offset, offset + limit);
    const selectedEntry =
      request.includeEntryId && !page.some((item) => item.id === request.includeEntryId)
        ? entries.find((entry) => entry.id === request.includeEntryId)
        : undefined;

    return {
      entries: page,
      ...(selectedEntry && { selectedEntry }),
      ...(entries.length !== this.entries.length && { storedCount: this.entries.length }),
      totalCount: entries.length
    };
  }

  addStarted(item: QueueItem): DownloadHistoryEntry {
    if (this.canRecord() && item.historyEntryId) {
      const reusableEntry = this.entries.find(
        (entry) =>
          entry.id === item.historyEntryId && entry.status === 'fetched' && !entry.metadata.playlist
      );
      if (reusableEntry) {
        Object.assign(reusableEntry, {
          queueItemId: item.id,
          metadata: item.metadata,
          exportSettings: mergeExportSettings(item.exportSettings),
          settings: item.settings,
          status: 'started' as const,
          outputPath: undefined,
          logPath: undefined,
          error: undefined,
          updatedAt: now()
        });
        this.writeTrimmedAndBroadcast();
        return reusableEntry;
      }
    }

    const timestamp = now();
    const entry: DownloadHistoryEntry = {
      id: randomUUID(),
      queueItemId: item.id,
      metadata: item.metadata,
      exportSettings: mergeExportSettings(item.exportSettings),
      settings: item.settings,
      status: 'started',
      createdAt: timestamp,
      updatedAt: timestamp
    };

    if (!this.canRecord()) return entry;
    this.entries = [entry, ...this.entries];
    this.writeTrimmedAndBroadcast();
    return entry;
  }

  recordFetch(request: RecordFetchHistoryRequest): DownloadHistoryEntry {
    const timestamp = now();
    const entry: DownloadHistoryEntry = {
      id: randomUUID(),
      metadata: request.metadata,
      exportSettings: mergeExportSettings(request.exportSettings),
      settings: request.settings,
      status: request.status,
      createdAt: timestamp,
      updatedAt: timestamp,
      logPath: request.logPath,
      error: request.error
    };

    if (!this.canRecord()) return entry;
    this.entries = [entry, ...this.entries];
    this.writeTrimmedAndBroadcast();
    return entry;
  }

  async updateExportSettings(
    entryId: string,
    exportSettings: ExportSettings
  ): Promise<IpcResult<DownloadHistoryEntry>> {
    const entry = this.entries.find((candidate) => candidate.id === entryId);
    if (!entry) {
      return fail('NOT_FOUND', 'History entry not found.');
    }

    if (!isHistoryEntryEditable(entry.status)) {
      return fail(
        'VALIDATION_ERROR',
        'Export settings can only be edited for fetched, failed, or cancelled history entries.'
      );
    }

    entry.exportSettings = mergeExportSettings(exportSettings);
    entry.updatedAt = now();
    this.persistence.scheduleWrite();
    return ok(entry);
  }

  async update(
    entryId: string,
    status: DownloadHistoryStatus,
    update: Partial<Pick<DownloadHistoryEntry, 'outputPath' | 'logPath' | 'error'>>
  ): Promise<DownloadHistoryEntry | undefined> {
    const entry = this.entries.find((candidate) => candidate.id === entryId);
    if (!entry) {
      return undefined;
    }

    Object.assign(entry, update, { status, updatedAt: now() });
    this.trimToLimit();
    await this.flushAndBroadcast();
    return entry;
  }

  async startDownload(
    sender: WebContents,
    downloadService: Pick<DownloadService, 'isActive' | 'start'>,
    entryId: string,
    preferences?: () => DownloadHistoryEntry['settings']
  ): Promise<IpcResult<DownloadProgress>> {
    const entry = this.entries.find((candidate) => candidate.id === entryId);
    if (!entry) {
      return fail('NOT_FOUND', 'History entry not found.');
    }

    if (entry.metadata.playlist) {
      return fail('VALIDATION_ERROR', 'Add playlist items to the queue before downloading.');
    }

    if (!canStartHistoryDirectDownload(entry.status)) {
      return fail(
        'VALIDATION_ERROR',
        'Only fetched, failed, or cancelled history entries can be downloaded directly.'
      );
    }

    if (downloadService.isActive()) {
      return fail('BUSY', 'A download is already running.');
    }

    const previous = { ...entry };
    this.promoteToStarted(entry);
    try {
      await this.flushAndBroadcast();
    } catch {
      Object.assign(entry, previous, {
        logPath: previous.logPath,
        outputPath: previous.outputPath,
        error: previous.error,
        queueItemId: previous.queueItemId
      });
      this.writeAndBroadcast();
      return fail('PROCESS_FAILED', 'Could not save download history.');
    }

    let recordedLogPath: string | undefined;
    const result = await downloadService
      .start(
        sender,
        {
          metadata: entry.metadata,
          exportSettings: entry.exportSettings,
          settings: preferences ? withCookieConsent(entry.settings, preferences()) : entry.settings,
          outputPath: entry.exportSettings.savePath
        },
        {
          onProgress: (progress) => {
            if (recordedLogPath || !progress.logPath) {
              return;
            }

            recordedLogPath = progress.logPath;
            void this.attachLogPath(entry.id, progress.logPath).catch(() =>
              this.persistence.scheduleWrite()
            );
          }
        }
      )
      .catch(() => fail<DownloadProgress>('PROCESS_FAILED', 'Could not start the download.'));
    // A diagnostic write failure must not turn a published file into a failed job.
    if (result.ok) {
      await this.update(entry.id, 'completed', {
        outputPath: result.data.outputPath,
        logPath: result.data.logPath
      }).catch(() => this.persistence.scheduleWrite());
      return result;
    }

    const status = result.error.code === 'CANCELLED' ? 'cancelled' : 'failed';
    await this.update(entry.id, status, {
      error: result.error.message,
      logPath: result.error.details
    }).catch(() => this.persistence.scheduleWrite());
    return result;
  }

  remove(entryId: string): void {
    this.entries = this.entries.filter((entry) => entry.id !== entryId);
    this.writeAndBroadcast();
  }

  removeMany(entryIds: string[]): void {
    const selectedIds = new Set(entryIds);
    this.entries = this.entries.filter((entry) => !selectedIds.has(entry.id));
    this.writeAndBroadcast();
  }

  clear(): void {
    this.entries = [];
    this.writeAndBroadcast();
  }

  find(entryId: string): DownloadHistoryEntry | undefined {
    return this.entries.find((entry) => entry.id === entryId);
  }

  findPlaylistByRequestId(requestId: string): DownloadHistoryEntry | undefined {
    return this.entries.find(
      (entry) => entry.metadata.playlist && entry.metadata.requestId === requestId
    );
  }

  findReusableFetchedByRequestId(requestId: string): DownloadHistoryEntry | undefined {
    return this.entries.find(
      (entry) =>
        entry.status === 'fetched' &&
        !entry.metadata.playlist &&
        entry.metadata.requestId === requestId
    );
  }

  async getFileSize(entryId: string): Promise<number | null> {
    const entry = this.find(entryId);
    if (entry?.status !== 'completed' || !entry.outputPath) return null;

    try {
      const file = await stat(entry.outputPath);
      return file.isFile() ? file.size : null;
    } catch {
      // A saved download may have been moved or its drive disconnected.
      return null;
    }
  }

  openOutput(entryId: string): boolean {
    const outputPath = this.find(entryId)?.outputPath;
    if (!outputPath || !existsSync(outputPath)) {
      return false;
    }

    shell.showItemInFolder(outputPath);
    return true;
  }

  async openMedia(entryId: string): Promise<boolean> {
    const outputPath = this.find(entryId)?.outputPath;
    if (
      !outputPath ||
      !/\.(mp4|mov|webm|mkv|mp3|wav)$/i.test(outputPath) ||
      !existsSync(outputPath)
    ) {
      return false;
    }

    const error = await shell.openPath(outputPath);
    return error.length === 0;
  }

  async openFolder(entryId: string): Promise<boolean> {
    const outputPath = this.find(entryId)?.outputPath;
    if (!outputPath || !existsSync(outputPath)) {
      return false;
    }

    shell.showItemInFolder(outputPath);
    return true;
  }

  async copySource(entryId: string): Promise<boolean> {
    const url = this.find(entryId)?.metadata.webpageUrl ?? this.find(entryId)?.metadata.url;
    if (!url) {
      return false;
    }

    await clipboard.writeText(url);
    return true;
  }

  expire(days: number, time = Date.now()): void {
    if (!Number.isFinite(days) || days <= 0) return;
    const cutoff = time - days * 86400000;
    const remaining = this.entries.filter(
      (entry) => entry.status === 'started' || !(Date.parse(entry.createdAt) < cutoff)
    );
    if (remaining.length !== this.entries.length) {
      this.entries = remaining;
      this.writeAndBroadcast();
    }
  }

  enforceLimit(): boolean {
    const trimmed = this.trimToLimit();
    if (trimmed) {
      this.writeAndBroadcast();
    }

    return trimmed;
  }

  async dispose(): Promise<void> {
    await this.persistence.flushPendingOnDispose();
  }

  private trimToLimit(): boolean {
    const limit = Math.max(0, Math.trunc(this.getHistoryLimitItems()));
    if (!Number.isFinite(limit) || limit < 0) {
      return false;
    }

    if (this.entries.length <= limit) {
      return false;
    }

    // In-flight rows must remain addressable until their terminal status
    // has been recorded, even at a limit below the concurrency setting.
    const ordered = this.get();
    const kept = ordered.filter((entry, index) => index < limit || entry.status === 'started');
    if (kept.length === this.entries.length) return false;
    this.entries = kept;
    return true;
  }

  private promoteToStarted(entry: DownloadHistoryEntry): void {
    Object.assign(entry, {
      queueItemId: undefined,
      status: 'started' as const,
      outputPath: undefined,
      logPath: undefined,
      error: undefined,
      updatedAt: now()
    });
  }

  private async attachLogPath(entryId: string, logPath: string): Promise<void> {
    const entry = this.entries.find((candidate) => candidate.id === entryId);
    if (!entry || entry.logPath === logPath) {
      return;
    }

    entry.logPath = logPath;
    entry.updatedAt = now();
    await this.flushAndBroadcast();
  }

  private writeTrimmedAndBroadcast(): void {
    this.trimToLimit();
    this.writeAndBroadcast();
  }

  private writeAndBroadcast(): void {
    this.persistence.scheduleWrite();
    this.broadcast();
  }

  private async flushAndBroadcast(): Promise<void> {
    this.broadcast();
    await this.persistence.flushNow();
  }

  private broadcast(visibilityChanged = false): void {
    const event: HistoryChangedEvent = {
      totalCount: this.visibleEntries(this.entries).length,
      ...(visibilityChanged && { visibilityChanged })
    };
    for (const contents of webContents.getAllWebContents()) {
      if (!contents.isDestroyed()) {
        contents.send(IPC_CHANNELS.history.changed, event);
      }
    }
  }
}
