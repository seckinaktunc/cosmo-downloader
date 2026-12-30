import { create } from 'zustand';
import { getSourceUrl } from '@renderer/lib/utils';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { sameExportOptions } from '@shared/exportPreferences';
import { downloadDirectory, formatFileName } from '@shared/fileNaming';
import {
  isQueueDuplicateCandidate,
  playlistEntryMetadata,
  playlistKey,
  summarizePlaylist
} from '@shared/playlist';
import { buildOutputPath, getEffectiveSavePath, getStoredSavePathParts } from './outputPath';
import type {
  AppSettings,
  ExportSettings,
  QueueAddPlaylistRequest,
  QueueItem,
  VideoMetadata
} from '@shared/types';

type RequestedExport = { settings: AppSettings; exportSettings: ExportSettings };

function sameExport(a: ExportSettings, b: ExportSettings): boolean {
  return (
    sameExportOptions(a, b) &&
    a.trimStartSeconds === b.trimStartSeconds &&
    a.trimEndSeconds === b.trimEndSeconds
  );
}

function destination(
  metadata: VideoMetadata,
  { settings, exportSettings }: RequestedExport,
  requestedPath = exportSettings.savePath,
  directory = downloadDirectory(settings)
): string {
  const path =
    requestedPath ??
    buildOutputPath(
      directory,
      formatFileName(settings.fileNameTemplate ?? '{title}', metadata, exportSettings),
      exportSettings.outputFormat
    );
  return (
    getEffectiveSavePath(path, exportSettings.outputFormat, settings.createFolderPerDownload) ??
    path
  );
}

export function matchingQueueItem(
  items: QueueItem[],
  metadata: VideoMetadata,
  itemId?: string,
  requested?: RequestedExport
): QueueItem | undefined {
  if (itemId) {
    const selected = items.find((item) => item.id === itemId);
    if (selected || requested) return selected;
  }
  const key = playlistKey(getSourceUrl(metadata));
  const path = requested && destination(metadata, requested);
  let match: QueueItem | undefined;
  for (const item of items) {
    if (!isQueueDuplicateCandidate(item)) continue;
    const sameRequest = item.metadata.requestId === metadata.requestId;
    if ((requested || !sameRequest) && playlistKey(getSourceUrl(item.metadata)) !== key) continue;
    if (
      requested &&
      (!sameExport(item.exportSettings, requested.exportSettings) ||
        destination(item.metadata, item, item.requestedOutputPath) !== path)
    )
      continue;
    if (sameRequest) return item;
    match ??= item;
  }
  return match;
}

export async function startQueue(): Promise<void> {
  if (!(await useQueueStore.getState().flushExportSettingsSaves())) return;
  const queue = useQueueStore.getState();
  if (!queue.activeItemId) await (queue.paused ? queue.resume() : queue.start());
}

type Review = ReturnType<typeof summarizePlaylist> & {
  request: Omit<QueueAddPlaylistRequest, 'includeDuplicates'>;
  start: boolean;
};

function alreadyWaiting({ request, items }: Review): boolean {
  const { settings, metadata, exportSettings } = request;
  const directory =
    getStoredSavePathParts(exportSettings.savePath)?.leadingPath ?? downloadDirectory(settings);
  const track = {
    settings,
    exportSettings: {
      ...exportSettings,
      trimStartSeconds: 0,
      trimEndSeconds: undefined,
      savePath: undefined
    }
  };
  // A skipped playlist can contain many repeated tracks with different names.
  // Index the eligible jobs once, then check each requested destination.
  const waiting = new Map<string, Set<string>>();
  for (const item of useQueueStore.getState().items) {
    if (item.status !== 'pending' && item.status !== 'paused') continue;
    if (!sameExport(item.exportSettings, track.exportSettings)) continue;
    const key = playlistKey(getSourceUrl(item.metadata));
    const paths = waiting.get(key) ?? new Set<string>();
    paths.add(destination(item.metadata, item, item.requestedOutputPath));
    waiting.set(key, paths);
  }
  return items.some(({ entry, index }) => {
    const paths = waiting.get(playlistKey(entry.url));
    if (!paths) return false;
    const media = playlistEntryMetadata(metadata, entry, index, entry.id);
    return paths.has(destination(media, track, undefined, directory));
  });
}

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
  submit: async (review, includeDuplicates) => {
    if (get().busy) return;
    const { request, start } = review;
    set({ review: null, busy: true, error: undefined, result: undefined });
    try {
      const [historySaved, queueSaved] = await Promise.all([
        useHistoryStore.getState().flushExportSettingsSaves(),
        useQueueStore.getState().flushExportSettingsSaves()
      ]);
      if (!historySaved || !queueSaved) {
        set({
          error: !historySaved ? useHistoryStore.getState().error : useQueueStore.getState().error
        });
        return;
      }
      const result = await useQueueStore.getState().addPlaylist({ ...request, includeDuplicates });
      if (!result) {
        set({ error: useQueueStore.getState().error });
        return;
      }
      if (start && (result.added || alreadyWaiting(review))) await startQueue();
      set({ result, error: useQueueStore.getState().error });
    } catch (cause) {
      set({ error: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      set({ busy: false });
    }
  }
}));
