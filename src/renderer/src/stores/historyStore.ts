import { create } from 'zustand';
import type {
  DownloadHistoryEntry,
  ExportSettings,
  HistoryChangedEvent,
  HistoryListResult
} from '../../../shared/types';
import { createExportSettingsSaveBuffer } from '../lib/exportSettingsSaveBuffer';
import { useDownloadStore } from './downloadStore';
import { useUiStore } from './uiStore';

const HISTORY_PAGE_SIZE = 10;

let historyRequestToken = 0;

type LoadVisibleRangeOptions = {
  targetCount: number;
  includeEntryId?: string;
  showInitialLoading?: boolean;
  showLoadMore?: boolean;
  offset?: number;
};

type HistoryState = {
  entries: DownloadHistoryEntry[];
  totalCount: number;
  storedCount: number;
  loadedCount: number;
  isSubscribed: boolean;
  isLoadingInitial: boolean;
  isLoadingMore: boolean;
  hasOpenedPanel: boolean;
  error?: string;
  load: () => Promise<void>;
  loadMore: () => Promise<void>;
  ensureEntry: (entryId: string) => Promise<boolean>;
  markOpened: () => void;
  subscribe: () => void;
  remove: (entryId: string) => Promise<void>;
  removeMany: (entryIds: string[]) => Promise<void>;
  clear: () => Promise<void>;
  requeue: (entryId: string) => Promise<boolean>;
  startDownload: (entryId: string) => Promise<boolean>;
  updateExportSettings: (entryId: string, exportSettings: ExportSettings) => Promise<void>;
  flushExportSettingsSaves: () => Promise<boolean>;
  openOutput: (entryId: string) => Promise<void>;
  openMedia: (entryId: string) => Promise<boolean>;
  openFolder: (entryId: string) => Promise<boolean>;
  copySource: (entryId: string) => Promise<void>;
};

function syncActiveExportTarget(entries: DownloadHistoryEntry[]): void {
  const activeExportTarget = useUiStore.getState().activeExportTarget;
  if (
    activeExportTarget?.type === 'history' &&
    !entries.some((entry) => entry.id === activeExportTarget.entryId)
  ) {
    useUiStore.getState().setActiveExportTarget(null);
  }
}

function applyPage(set: (state: Partial<HistoryState>) => void, page: HistoryListResult): void {
  // Keep a search selection outside the visible page without advancing pagination.
  const entries = (page.selectedEntry ? [...page.entries, page.selectedEntry] : page.entries).map(
    (entry) => {
      const current = edits.current(entry.id);
      return current ? { ...entry, exportSettings: current } : entry;
    }
  );
  set({
    entries,
    totalCount: page.totalCount,
    storedCount: page.storedCount ?? page.totalCount,
    loadedCount: page.entries.length,
    error: undefined
  });
  syncActiveExportTarget(entries);
}

function applyExportSettings(
  set: (state: Partial<HistoryState> | ((state: HistoryState) => Partial<HistoryState>)) => void,
  entryId: string,
  exportSettings: ExportSettings
): void {
  set((state) => ({
    entries: state.entries.map((entry) =>
      entry.id === entryId ? { ...entry, exportSettings } : entry
    )
  }));
}

const edits = createExportSettingsSaveBuffer(
  (entryId, exportSettings) =>
    window.cosmo.history.updateExportSettings({ entryId, exportSettings }),
  async (id, message, isCurrent, previous) => {
    // Request only this entry. Reloading the whole page could overwrite edits on
    // other rows or cancel a loadMore request already in flight.
    const result = await window.cosmo.history
      .get({ offset: 0, limit: 0, includeEntryId: id })
      .catch(() => null);
    if (!isCurrent()) return;
    const saved = result?.ok ? result.data.selectedEntry?.exportSettings : undefined;
    const settings = saved ?? previous;
    if (settings) applyExportSettings(useHistoryStore.setState, id, settings);
    useHistoryStore.setState({ error: message });
  }
);

async function loadVisibleRange(
  set: (state: Partial<HistoryState>) => void,
  options: LoadVisibleRangeOptions
): Promise<HistoryListResult | null> {
  const targetCount = Math.max(0, Math.trunc(options.targetCount));
  const requestToken = ++historyRequestToken;

  if (options.showInitialLoading) {
    set({ isLoadingInitial: true });
  }
  if (options.showLoadMore) {
    set({ isLoadingMore: true });
  }

  try {
    const target = useUiStore.getState().activeExportTarget;
    const includeEntryId =
      options.includeEntryId ?? (target?.type === 'history' ? target.entryId : undefined);
    const offset = options.offset ?? 0;
    const result = await window.cosmo.history.get({
      offset,
      limit: targetCount - offset,
      ...(includeEntryId && { includeEntryId })
    });
    if (requestToken !== historyRequestToken) {
      return null;
    }

    if (!result.ok) {
      set({ error: result.error.message });
      return null;
    }

    if (offset) {
      // A save can finish while the next page is in flight. Keep the latest
      // edits on earlier rows, excluding any separately loaded search result.
      const prefix = useHistoryStore.getState().entries.slice(0, offset);
      const ids = new Set(prefix.map((entry) => entry.id));
      const page = result.data;
      if (page.entries.some((entry) => ids.has(entry.id)) || page.totalCount < targetCount) {
        return loadVisibleRange(set, { targetCount });
      }
      applyPage(set, {
        ...page,
        entries: prefix.concat(page.entries),
        selectedEntry:
          page.selectedEntry && !ids.has(page.selectedEntry.id) ? page.selectedEntry : undefined
      });
    } else applyPage(set, result.data);
    return result.data;
  } finally {
    if (requestToken === historyRequestToken) {
      set({ isLoadingInitial: false, isLoadingMore: false });
    }
  }
}

function nextLoadedCountAfterChange(
  currentState: Pick<HistoryState, 'hasOpenedPanel' | 'loadedCount' | 'totalCount'>,
  event: HistoryChangedEvent
): number {
  // Revealing an entire category must not load every matching item at once.
  if (event.visibilityChanged || !currentState.hasOpenedPanel) {
    return Math.min(HISTORY_PAGE_SIZE, event.totalCount);
  }

  if (event.totalCount > currentState.totalCount) {
    const positiveDelta = event.totalCount - currentState.totalCount;
    return currentState.loadedCount + positiveDelta;
  }

  return Math.min(currentState.loadedCount, event.totalCount);
}

export const useHistoryStore = create<HistoryState>((set, get) => ({
  entries: [],
  totalCount: 0,
  storedCount: 0,
  loadedCount: 0,
  isSubscribed: false,
  isLoadingInitial: false,
  isLoadingMore: false,
  hasOpenedPanel: false,

  load: async () => {
    await loadVisibleRange(set, {
      targetCount: HISTORY_PAGE_SIZE,
      showInitialLoading: true
    });
  },

  loadMore: async () => {
    const state = get();
    if (state.isLoadingInitial || state.isLoadingMore || state.loadedCount >= state.totalCount) {
      return;
    }

    await loadVisibleRange(set, {
      targetCount: Math.min(state.totalCount, state.loadedCount + HISTORY_PAGE_SIZE),
      offset: state.loadedCount,
      showLoadMore: true
    });
  },

  ensureEntry: async (entryId) => {
    if (!get().entries.some((entry) => entry.id === entryId)) {
      await loadVisibleRange(set, { targetCount: get().loadedCount, includeEntryId: entryId });
    }
    return get().entries.some((entry) => entry.id === entryId);
  },

  markOpened: () => {
    if (!get().hasOpenedPanel) {
      set({ hasOpenedPanel: true });
    }
  },

  subscribe: () => {
    if (get().isSubscribed) {
      return;
    }

    window.cosmo.history.onChanged((event) => {
      const targetCount = nextLoadedCountAfterChange(get(), event);
      void loadVisibleRange(set, { targetCount });
    });

    set({ isSubscribed: true });
  },

  remove: async (entryId) => {
    const result = await window.cosmo.history.remove({ entryId });
    if (!result.ok) {
      set({ error: result.error.message });
      return;
    }

    await loadVisibleRange(set, { targetCount: get().loadedCount });
  },

  removeMany: async (entryIds) => {
    const result = await window.cosmo.history.removeMany({ entryIds });
    if (!result.ok) {
      set({ error: result.error.message });
      return;
    }

    await loadVisibleRange(set, { targetCount: get().loadedCount });
  },

  clear: async () => {
    const result = await window.cosmo.history.clear();
    if (!result.ok) {
      set({ error: result.error.message });
      return;
    }

    await loadVisibleRange(set, { targetCount: 0 });
  },

  requeue: async (entryId) => {
    if (!(await edits.flush())) return false;
    const result = await window.cosmo.history.requeue({ entryId });
    set({
      error: !result.ok && result.error.code !== 'CANCELLED' ? result.error.message : undefined
    });
    return result.ok;
  },

  startDownload: async (entryId) => {
    if (!(await edits.flush())) return false;
    return useDownloadStore.getState().startHistory(entryId);
  },

  updateExportSettings: async (entryId, exportSettings) => {
    const previous = get().entries.find((entry) => entry.id === entryId)?.exportSettings;
    const save = edits.save(entryId, exportSettings, previous);
    applyExportSettings(set, entryId, exportSettings);
    await save;
  },

  flushExportSettingsSaves: edits.flush,

  openOutput: async (entryId) => {
    const result = await window.cosmo.history.openOutput({ entryId });
    if (!result.ok) {
      set({ error: result.error.message });
    }
  },

  openMedia: async (entryId) => {
    const result = await window.cosmo.history.openMedia({ entryId });
    if (!result.ok) {
      set({ error: result.error.message });
      return false;
    }

    return true;
  },

  openFolder: async (entryId) => {
    const result = await window.cosmo.history.openFolder({ entryId });
    if (!result.ok) {
      set({ error: result.error.message });
      return false;
    }

    return true;
  },

  copySource: async (entryId) => {
    const result = await window.cosmo.history.copySource({ entryId });
    if (!result.ok) {
      set({ error: result.error.message });
    }
  }
}));
