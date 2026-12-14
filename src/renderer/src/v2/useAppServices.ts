import { useEffect } from 'react';
import { useDownloadStore } from '../stores/downloadStore';
import { useHistoryStore } from '../stores/historyStore';
import { useQueueStore } from '../stores/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useUpdateStore } from '../stores/updateStore';
import { useVideoStore } from '../stores/videoStore';

// Connect the existing services without importing any of the V1 UI components.
export function useAppServices(): void {
  const loadSettings = useSettingsStore((state) => state.load);
  const loadHistory = useHistoryStore((state) => state.load);
  const loadQueue = useQueueStore((state) => state.load);
  const loadUpdates = useUpdateStore((state) => state.load);
  const subscribeToDownloads = useDownloadStore((state) => state.subscribe);
  const subscribeToHistory = useHistoryStore((state) => state.subscribe);
  const subscribeToQueue = useQueueStore((state) => state.subscribe);
  const subscribeToUpdates = useUpdateStore((state) => state.subscribe);
  const subscribeToVideo = useVideoStore((state) => state.subscribe);

  useEffect(() => {
    void loadSettings();
    void loadQueue();
    void loadHistory();
    void loadUpdates();
    subscribeToDownloads();
    subscribeToQueue();
    subscribeToHistory();
    subscribeToUpdates();
    subscribeToVideo();
  }, [
    loadSettings,
    loadQueue,
    loadHistory,
    loadUpdates,
    subscribeToDownloads,
    subscribeToQueue,
    subscribeToHistory,
    subscribeToUpdates,
    subscribeToVideo
  ]);
}
