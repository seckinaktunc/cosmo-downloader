import { create } from 'zustand';
import type {
  AppSettings,
  DownloadProgress,
  ExportSettings,
  QueueAddPlaylistRequest,
  QueueAddPlaylistResult,
  QueueItem,
  QueueProgressEvent,
  QueueSnapshot,
  VideoMetadata
} from '../../../shared/types';
import { createExportSettingsSaveBuffer } from '../lib/exportSettingsSaveBuffer';
import { useUiStore } from './uiStore';

type QueueState = {
  items: QueueItem[];
  activeItemId?: string;
  paused: boolean;
  run?: QueueSnapshot['run'];
  progressById: Record<string, DownloadProgress | undefined>;
  isSubscribed: boolean;
  error?: string;
  load: () => Promise<void>;
  subscribe: () => void;
  add: (
    metadata: VideoMetadata,
    exportSettings: ExportSettings,
    settings: AppSettings
  ) => Promise<QueueItem | null>;
  addPlaylist: (
    request: QueueAddPlaylistRequest
  ) => Promise<Omit<QueueAddPlaylistResult, 'snapshot'> | undefined>;
  start: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  cancelActive: (expectedIds?: string[]) => Promise<void>;
  skipActive: (itemId?: string) => Promise<void>;
  remove: (itemId: string) => Promise<void>;
  removeMany: (itemIds: string[]) => Promise<void>;
  retry: (itemId: string) => Promise<boolean>;
  reorder: (itemId: string, direction: 'up' | 'down') => Promise<void>;
  move: (itemId: string, targetIndex: number) => Promise<void>;
  moveMany: (itemIds: string[], targetIndex: number) => Promise<boolean>;
  updateExportSettings: (itemId: string, exportSettings: ExportSettings) => Promise<void>;
  flushExportSettingsSaves: () => Promise<boolean>;
  clear: () => Promise<void>;
};

function applySnapshot(
  set: (state: Partial<QueueState> | ((state: QueueState) => Partial<QueueState>)) => void,
  snapshot: QueueSnapshot
): void {
  set((state) => {
    const activeProgressIds = new Set(
      snapshot.items.filter((item) => item.status === 'active').map((item) => item.id)
    );
    const progressById = Object.fromEntries(
      Object.entries({ ...snapshot.progressById, ...state.progressById }).filter(
        ([itemId, progress]) => progress != null && activeProgressIds.has(itemId)
      )
    );

    return {
      items: snapshot.items.map((item) => {
        const current = edits.current(item.id);
        return current && item.status !== 'active'
          ? { ...item, exportSettings: current, requestedOutputPath: current.savePath }
          : item;
      }),
      activeItemId: snapshot.activeItemId,
      paused: snapshot.paused,
      run: snapshot.run,
      progressById,
      error: undefined
    };
  });

  const activeExportTarget = useUiStore.getState().activeExportTarget;
  if (
    activeExportTarget?.type === 'queue' &&
    !snapshot.items.some((item) => item.id === activeExportTarget.itemId)
  ) {
    useUiStore.getState().setActiveExportTarget(null);
  }
}

function applyProgressEvent(
  set: (state: Partial<QueueState> | ((state: QueueState) => Partial<QueueState>)) => void,
  event: QueueProgressEvent
): void {
  set((state) => {
    const progressById = { ...state.progressById };

    if (event.cleared || event.progress == null) {
      delete progressById[event.itemId];
    } else {
      progressById[event.itemId] = event.progress;
    }

    return { progressById };
  });
}

function applyExportSettings(
  set: (state: Partial<QueueState> | ((state: QueueState) => Partial<QueueState>)) => void,
  itemId: string,
  exportSettings: ExportSettings
): void {
  set((state) => ({
    items: state.items.map((item) =>
      item.id === itemId
        ? { ...item, exportSettings, requestedOutputPath: exportSettings.savePath }
        : item
    )
  }));
}

const edits = createExportSettingsSaveBuffer(
  (itemId, exportSettings) => window.cosmo.queue.updateExportSettings({ itemId, exportSettings }),
  async (id, message, isCurrent, previous) => {
    const result = await window.cosmo.queue.get().catch(() => null);
    if (!isCurrent()) return;
    const saved = result?.ok ? result.data.items.find((item) => item.id === id) : undefined;
    const settings = saved?.exportSettings ?? previous;
    if (settings) applyExportSettings(useQueueStore.setState, id, settings);
    useQueueStore.setState({ error: message });
  }
);

export const useQueueStore = create<QueueState>((set, get) => ({
  items: [],
  paused: true,
  progressById: {},
  isSubscribed: false,

  load: async () => {
    const initial = get().items;
    const result = await window.cosmo.queue.get();
    // A later structural broadcast supersedes an in-flight startup read.
    if (get().items !== initial) return;
    if (result.ok) {
      applySnapshot(set, result.data);
    } else {
      set({ error: result.error.message });
    }
  },

  subscribe: () => {
    if (get().isSubscribed) {
      return;
    }

    window.cosmo.queue.onSnapshot((snapshot) => applySnapshot(set, snapshot));
    window.cosmo.queue.onProgress((event) => applyProgressEvent(set, event));
    set({ isSubscribed: true });
  },

  add: async (metadata, exportSettings, settings) => {
    const previousIds = new Set(get().items.map((item) => item.id));
    const result = await window.cosmo.queue.add({ metadata, exportSettings, settings });
    if (result.ok) {
      applySnapshot(set, result.data);
      return result.data.items.find((item) => !previousIds.has(item.id)) ?? null;
    }

    set({ error: result.error.code === 'CANCELLED' ? undefined : result.error.message });
    return null;
  },

  addPlaylist: async (request) => {
    const result = await window.cosmo.queue.addPlaylist(request);
    if (!result.ok) {
      set({ error: result.error.message });
      return;
    }
    const { snapshot, added, skipped } = result.data;
    applySnapshot(set, snapshot);
    return { added, skipped };
  },

  start: async () => {
    if (!(await edits.flush())) return;
    const result = await window.cosmo.queue.start();
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  },

  pause: async () => {
    const result = await window.cosmo.queue.pause();
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  },

  resume: async () => {
    if (!(await edits.flush())) return;
    const result = await window.cosmo.queue.resume();
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  },

  cancelActive: async (expectedIds) => {
    const result = expectedIds
      ? await window.cosmo.queue.cancelActive(expectedIds)
      : await window.cosmo.queue.cancelActive();
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  },

  skipActive: async (itemId) => {
    const result = await window.cosmo.queue.skipActive(itemId);
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  },

  remove: async (itemId) => {
    const result = await window.cosmo.queue.remove({ itemId });
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  },

  removeMany: async (itemIds) => {
    const result = await window.cosmo.queue.removeMany({ itemIds });
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  },

  retry: async (itemId) => {
    if (!(await edits.flush())) return false;
    const result = await window.cosmo.queue.retry({ itemId });
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
    return result.ok;
  },

  reorder: async (itemId, direction) => {
    const result = await window.cosmo.queue.reorder({ itemId, direction });
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  },

  move: async (itemId, targetIndex) => {
    const result = await window.cosmo.queue.move({ itemId, targetIndex });
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  },

  moveMany: async (itemIds, targetIndex) => {
    const result = await window.cosmo.queue.moveMany({ itemIds, targetIndex });
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
    return result.ok;
  },

  updateExportSettings: async (itemId, exportSettings) => {
    const previous = get().items.find((item) => item.id === itemId)?.exportSettings;
    const save = edits.save(itemId, exportSettings, previous);
    applyExportSettings(set, itemId, exportSettings);
    await save;
  },

  flushExportSettingsSaves: edits.flush,

  clear: async () => {
    const result = await window.cosmo.queue.clear();
    if (result.ok) applySnapshot(set, result.data);
    else set({ error: result.error.message });
  }
}));
