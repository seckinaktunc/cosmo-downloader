import { useSyncExternalStore } from 'react';
import { useDownloadStore } from '@renderer/stores/downloadStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import type { ActiveTransfer } from '@renderer/lib/downloadProgress';
import { SAMPLE_INTERVAL, TransferEstimates } from '@renderer/lib/transferEstimates';

// Share one clock and one set of estimates between the button and hover cards.
const listeners = new Set<() => void>();
let current: ActiveTransfer[] = [];
let stop: (() => void) | undefined;

function watch(): () => void {
  const estimates = new TransferEstimates();
  let timer: ReturnType<typeof setInterval> | undefined;
  let items = useQueueStore.getState().items;
  let active = items.filter((item) => item.status === 'active');

  function refresh(): void {
    const queue = useQueueStore.getState();
    if (queue.items !== items) {
      items = queue.items;
      active = items.filter((item) => item.status === 'active');
    }
    const transfers: ActiveTransfer[] = active.map((item) => ({
      id: item.id,
      item,
      title: item.metadata.title,
      progress: queue.progressById[item.id] ?? item.progress
    }));
    const direct = useDownloadStore.getState();
    if (!active.length && (direct.stage === 'downloading' || direct.stage === 'processing')) {
      transfers.push({ id: 'direct', title: '', progress: direct.progress ?? undefined });
    }
    if (!transfers.length && !current.length) return;
    if (!transfers.length) {
      clearInterval(timer);
      timer = undefined;
    } else timer ??= setInterval(refresh, SAMPLE_INTERVAL);
    current = estimates.update(transfers, performance.now());
    for (const notify of listeners) notify();
  }

  const offQueue = useQueueStore.subscribe((state, previous) => {
    if (state.items !== previous.items || state.progressById !== previous.progressById) refresh();
  });
  const offDirect = useDownloadStore.subscribe((state, previous) => {
    if (state.stage !== previous.stage || state.progress !== previous.progress) refresh();
  });
  refresh();
  return () => {
    clearInterval(timer);
    offQueue();
    offDirect();
    current = [];
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) stop = watch();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stop?.();
      stop = undefined;
    }
  };
}

export const activeTransfers = { subscribe, getSnapshot: (): ActiveTransfer[] => current };

export function useActiveTransfers(): ActiveTransfer[] {
  const { subscribe, getSnapshot } = activeTransfers;
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
