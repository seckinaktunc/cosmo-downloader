import { useState, type MouseEvent } from 'react';
import { getContentAfterItemActivation } from '@renderer/lib/logSources';
import { useUiStore } from '@renderer/stores/uiStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import type { DownloadHistoryEntry, MediaTab, QueueItem } from '../../../shared/types';
import { useSearchStore } from './searchStore';
import { openMediaItem } from './mediaTabs';

export type MediaSelection = {
  tab: MediaTab;
  activeId?: string;
  selectedIds: Set<string>;
  activate: (event: MouseEvent, id: string) => void;
  clear: () => void;
};

export function useMediaSelection(
  tab: MediaTab,
  items: (DownloadHistoryEntry | QueueItem)[]
): MediaSelection {
  const target = useUiStore((state) => state.activeExportTarget);
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const activeId =
    target?.type !== tab ? undefined : target.type === 'queue' ? target.itemId : target.entryId;
  const selectedIds = new Set(
    items
      .filter((item) => item.status !== 'active' && selection.has(item.id))
      .map((item) => item.id)
  );

  function activate(event: MouseEvent, id: string): void {
    if (event.metaKey || event.ctrlKey) {
      const next = new Set(selectedIds);
      if (next.has(id)) next.delete(id);
      else if (items.some((item) => item.id === id && item.status !== 'active')) next.add(id);
      setSelection(next);
    } else {
      setSelection(new Set());
    }

    useSearchStore.getState().edit(null);
    const video = useVideoStore.getState();
    if (video.stage === 'fetching_metadata') video.clear();
    const ui = useUiStore.getState();
    openMediaItem(tab, id);
    ui.setActiveContent(getContentAfterItemActivation(ui.activeContent));
  }

  function clear(): void {
    setSelection(new Set());
    if (activeId) useUiStore.getState().setActiveExportTarget(null);
  }

  return { tab, activeId, selectedIds, activate, clear };
}
