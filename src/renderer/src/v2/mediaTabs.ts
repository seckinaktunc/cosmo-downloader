import { create } from 'zustand';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUiStore } from '@renderer/stores/uiStore';
import type { MediaTab } from '../../../shared/types';

// The overlay is independent of the persisted History/Queue tab.
export const useMediaOverview = create<{ open: boolean; setOpen: (open: boolean) => void }>(
  (set) => ({ open: false, setOpen: (open) => set({ open }) })
);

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
