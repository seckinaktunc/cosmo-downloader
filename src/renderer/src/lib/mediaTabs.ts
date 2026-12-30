import { create } from 'zustand';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUiStore, type Content } from '@renderer/stores/uiStore';
import type { MediaTab, VideoMetadata } from '@shared/types';

// The overlay is independent of the persisted History/Queue tab.
type PlaylistTrack = { parentId: string; index: number; metadata: VideoMetadata };
export const useMediaOverview = create<{
  open: boolean;
  track?: PlaylistTrack;
  setOpen: (open: boolean) => void;
  setTrack: (track?: PlaylistTrack) => void;
}>((set) => ({
  open: false,
  setOpen: (open) => set({ open, track: undefined }),
  setTrack: (track) => set({ track })
}));

export function useMediaTab(): MediaTab | undefined {
  // Avoid mounting History while the saved Queue tab is still loading.
  return useSettingsStore(({ settings, error }) =>
    settings || error ? (settings?.lastMediaTab ?? 'history') : undefined
  );
}

export function openMediaTab(tab: MediaTab): void {
  const { settings, update } = useSettingsStore.getState();
  if (settings?.lastMediaTab !== tab) void update({ lastMediaTab: tab });
}

export function openMediaItem(tab: MediaTab, id: string): void {
  openMediaTab(tab);
  useUiStore
    .getState()
    .setActiveExportTarget(
      tab === 'queue' ? { type: 'queue', itemId: id } : { type: 'history', entryId: id }
    );
}

export function getContentAfterItemActivation(activeContent: Content): Content {
  return activeContent === 'logs' ? 'logs' : 'exportSettings';
}

// Search can return one entry beyond the loaded page. Keep it visible without paging to it.
export function historyRows<T extends { id: string }>(
  entries: T[],
  loadedCount: number,
  activeId: string | undefined,
  selectedIds: Set<string>
): T[] {
  const extra = entries[loadedCount];
  if (!extra) return entries;
  const page = entries.slice(0, loadedCount);
  return activeId === extra.id || selectedIds.has(extra.id) ? [extra, ...page] : page;
}
