import type {
  DownloadHistoryEntry,
  DownloadProgress,
  MediaLogSource,
  MetadataFetchLifecycleEvent,
  QueueItem,
  VideoMetadata
} from '../../../shared/types';
import type { ActiveExportTarget } from '../stores/uiStore';

type LogSelection = {
  target: ActiveExportTarget | null;
  queue: QueueItem[];
  progressById: Record<string, DownloadProgress | undefined>;
  history: DownloadHistoryEntry[];
  preview: VideoMetadata | null;
  track?: { parentId: string; metadata: VideoMetadata };
  fetchLog: MetadataFetchLifecycleEvent | null;
  consumedPreviewId?: string;
};

export function startsPreview(item: QueueItem, requestId: string): boolean {
  return item.metadata.requestId === requestId || item.playlistRequestId === requestId;
}

// null means the selected media has no log. Only undefined allows a different log to appear.
export function resolvePinnedLog({
  target,
  queue,
  progressById,
  history,
  preview,
  track,
  fetchLog,
  consumedPreviewId
}: LogSelection): MediaLogSource | null | undefined {
  const downloadPath = (item: QueueItem): string | undefined =>
    progressById[item.id]?.logPath ?? item.progress?.logPath ?? item.logPath;
  if (target?.type === 'queue') {
    const item = queue.find((candidate) => candidate.id === target.itemId);
    if (!item) return null;
    const logPath = downloadPath(item) ?? item.metadata.fetchLogPath;
    return logPath ? { source: 'queue', title: item.metadata.title, logPath } : null;
  }

  if (target?.type === 'history') {
    const entry = history.find((candidate) => candidate.id === target.entryId);
    if (!entry) return null;
    // Queued downloads don't save the final history log path until the attempt ends.
    const running =
      entry.status === 'started' &&
      queue.find((item) => item.id === entry.queueItemId && item.historyEntryId === entry.id);
    const logPath =
      (running ? downloadPath(running) : undefined) ?? entry.logPath ?? entry.metadata.fetchLogPath;
    return logPath ? { source: 'history', title: entry.metadata.title, logPath } : null;
  }

  if (fetchLog && fetchLog.state !== 'cancelled' && (fetchLog.state === 'started' || !preview)) {
    return { source: 'preview', title: fetchLog.url, logPath: fetchLog.logPath };
  }

  const active = queue.find((item) => item.status === 'active');
  if (
    preview &&
    consumedPreviewId !== preview.requestId &&
    !queue.some((item) => item.status === 'active' && startsPreview(item, preview.requestId))
  ) {
    const media = track?.parentId === preview.requestId ? track.metadata : preview;
    const logPath =
      media.fetchLogPath ??
      (fetchLog?.requestId === media.requestId ? fetchLog.logPath : undefined);
    return logPath ? { source: 'preview', title: media.title, logPath } : null;
  }

  if (active) {
    const logPath = downloadPath(active);
    if (logPath) return { source: 'queue', title: active.metadata.title, logPath };
  }
  return undefined;
}
