import { create } from 'zustand';
import { getSourceUrl } from '@renderer/lib/utils';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useHistoryStore } from '@renderer/stores/historyStore';
import {
  isQueueDuplicateCandidate,
  playlistKey,
  summarizePlaylist
} from '../../../shared/playlist';
import type {
  ExportSettings,
  QueueAddPlaylistRequest,
  QueueItem,
  VideoMetadata
} from '../../../shared/types';

export function matchingQueueItem(
  items: QueueItem[],
  metadata: VideoMetadata,
  itemId?: string
): QueueItem | undefined {
  if (itemId) {
    const selected = items.find((item) => item.id === itemId);
    if (selected) return selected;
  }
  const key = playlistKey(getSourceUrl(metadata));
  return (
    items.find(
      (item) => isQueueDuplicateCandidate(item) && item.metadata.requestId === metadata.requestId
    ) ??
    items.find(
      (item) => isQueueDuplicateCandidate(item) && playlistKey(getSourceUrl(item.metadata)) === key
    )
  );
}

export async function startQueue(): Promise<void> {
  await useQueueStore.getState().flushExportSettingsSaves();
  const queue = useQueueStore.getState();
  if (!queue.activeItemId) await (queue.paused ? queue.resume() : queue.start());
}

type Review = ReturnType<typeof summarizePlaylist> & {
  request: Omit<QueueAddPlaylistRequest, 'includeDuplicates'>;
  start: boolean;
};

type PlaylistQueue = {
  review: Review | null;
  busy: boolean;
  result?: { added: number; skipped: number };
  error?: string;
  request: (
    metadata: VideoMetadata,
    exportSettings: ExportSettings,
    start?: boolean,
    index?: number,
    readd?: boolean
  ) => void;
  submit: (review: Review, includeDuplicates: boolean) => Promise<void>;
  dismiss: () => void;
};

export const usePlaylistQueue = create<PlaylistQueue>((set, get) => ({
  review: null,
  busy: false,
  dismiss: () => set({ review: null, result: undefined, error: undefined }),
  request: (metadata, exportSettings, start = false, index, readd = false) => {
    const settings = useSettingsStore.getState().settings;
    if (get().busy || get().review || !settings || !metadata.playlist) return;
    const entries = metadata.playlist.entries;
    const indices = index == null ? entries.map((_, i) => i) : [index];
    const summary = summarizePlaylist(entries, useQueueStore.getState().items, indices);
    const review = { request: { metadata, indices, exportSettings, settings }, start, ...summary };
    const policy = settings.duplicateQueueItems ?? 'ask';
    if ((summary.duplicates && !readd && policy === 'ask') || summary.unavailable) {
      set({
        review: policy === 'ask' ? review : { ...review, duplicates: 0 },
        error: undefined,
        result: undefined
      });
    } else void get().submit(review, policy === 'allow' || (readd && policy === 'ask'));
  },
  submit: async ({ request, start }, includeDuplicates) => {
    if (get().busy) return;
    set({ review: null, busy: true, error: undefined, result: undefined });
    try {
      await Promise.all([
        useHistoryStore.getState().flushExportSettingsSaves(),
        useQueueStore.getState().flushExportSettingsSaves()
      ]);
      const result = await useQueueStore.getState().addPlaylist({ ...request, includeDuplicates });
      if (!result) {
        set({ error: useQueueStore.getState().error });
        return;
      }
      if (start) {
        const requestedKeys = new Set(
          request.indices.map((index) => playlistKey(request.metadata.playlist!.entries[index].url))
        );
        const alreadyWaiting = useQueueStore
          .getState()
          .items.some(
            (item) =>
              (item.status === 'pending' || item.status === 'paused') &&
              requestedKeys.has(playlistKey(getSourceUrl(item.metadata)))
          );
        if (result.added || alreadyWaiting) await startQueue();
      }
      set({ result, error: useQueueStore.getState().error });
    } catch (cause) {
      set({ error: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      set({ busy: false });
    }
  }
}));
