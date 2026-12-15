import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useUiStore, type ActiveExportTarget } from '@renderer/stores/uiStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import type { DownloadHistoryEntry, QueueItem, VideoMetadata } from '../../../shared/types';

export type SummaryMedia =
  | { source: 'queue'; metadata: VideoMetadata; item: QueueItem; active: boolean }
  | { source: 'history'; metadata: VideoMetadata; item: DownloadHistoryEntry }
  | { source: 'preview'; metadata: VideoMetadata | null };

// The active download takes precedence without changing the user's export selection.
export function resolveSummaryMedia(
  target: ActiveExportTarget | null,
  preview: VideoMetadata | null,
  queue: QueueItem[],
  activeId: string | undefined,
  history: DownloadHistoryEntry[]
): SummaryMedia {
  const active = activeId && queue.find((item) => item.id === activeId);
  if (active) return { source: 'queue', item: active, metadata: active.metadata, active: true };

  if (target?.type === 'queue') {
    const item = queue.find((item) => item.id === target.itemId);
    if (item) return { source: 'queue', item, metadata: item.metadata, active: false };
  } else if (target?.type === 'history') {
    const item = history.find((item) => item.id === target.entryId);
    if (item) return { source: 'history', item, metadata: item.metadata };
  }

  return { source: 'preview', metadata: preview };
}

export function useSummaryMedia(): SummaryMedia {
  const target = useUiStore((state) => state.activeExportTarget);
  const preview = useVideoStore((state) => state.metadata);
  const queue = useQueueStore((state) => state.items);
  const activeId = useQueueStore((state) => state.activeItemId);
  const history = useHistoryStore((state) => state.entries);
  return resolveSummaryMedia(target, preview, queue, activeId, history);
}
