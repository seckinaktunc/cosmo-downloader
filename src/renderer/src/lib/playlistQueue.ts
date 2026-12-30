import { create } from 'zustand';
import { getSourceUrl } from '@renderer/lib/utils';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { sameExport } from './exportSettings';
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

function destination(
  metadata: VideoMetadata,
  { settings, exportSettings }: RequestedExport,
  requestedPath = exportSettings.savePath,
  directory = downloadDirectory(settings)
): string {
  const path = requestedPath ?? namedPath(metadata, { settings, exportSettings }, directory);
  return (
    getEffectiveSavePath(path, exportSettings.outputFormat, settings.createFolderPerDownload) ??
    path
  );
}

function namedPath(
  metadata: VideoMetadata,
  { settings, exportSettings }: RequestedExport,
  directory: string
): string {
  return buildOutputPath(
    directory,
    formatFileName(settings.fileNameTemplate ?? '{title}', metadata, exportSettings),
    exportSettings.outputFormat
  );
}

export function matchingQueueItem(
  items: QueueItem[],
  metadata: VideoMetadata,
  itemId: string | undefined,
  requested: RequestedExport,
  action: 'start' | 'remove' = 'start'
): QueueItem | undefined {
  if (itemId) return items.find((item) => item.id === itemId);
  const key = playlistKey(getSourceUrl(metadata));
  const path = destination(metadata, requested);
  let match: QueueItem | undefined;
  for (const item of items) {
    if (!isQueueDuplicateCandidate(item)) continue;
    if (playlistKey(getSourceUrl(item.metadata)) !== key) continue;
    if (
      !sameExport(item.exportSettings, requested.exportSettings) ||
      destination(item.metadata, item, item.requestedOutputPath) !== path
    )
      continue;
    // A request can produce duplicate exports. Only explicit row IDs can
    // disambiguate a destructive action, even if one request ID matches.
    if (action === 'remove' && match) return undefined;
    if (action === 'start' && item.metadata.requestId === metadata.requestId) return item;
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

function trackExport({
  settings,
  exportSettings
}: RequestedExport): RequestedExport & { directory: string } {
  const directory =
    getStoredSavePathParts(exportSettings.savePath)?.leadingPath ?? downloadDirectory(settings);
  return {
    directory,
    settings,
    exportSettings: {
      ...exportSettings,
      trimStartSeconds: 0,
      trimEndSeconds: undefined,
      savePath: undefined
    }
  };
}

export function matchingPlaylistTrack(
  items: QueueItem[],
  playlist: VideoMetadata,
  index: number,
  requested: RequestedExport
): QueueItem | undefined {
  const entry = playlist.playlist?.entries[index];
  if (!entry || entry.unavailable) return;
  // Match the metadata and naming template used by buildPlaylistItems.
  // Fetched track details can have a different title or canonical URL.
  const metadata = playlistEntryMetadata(playlist, entry, index, entry.id);
  const { settings, exportSettings, directory } = trackExport(requested);
  const savePath = namedPath(metadata, { settings, exportSettings }, directory);
  return matchingQueueItem(
    items,
    metadata,
    undefined,
    { settings, exportSettings: { ...exportSettings, savePath } },
    'remove'
  );
}

function alreadyWaiting({ request, items }: Review): boolean {
  const { metadata } = request;
  const track = trackExport(request);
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
    return paths.has(destination(media, track, undefined, track.directory));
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
