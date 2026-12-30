import { useCallback, useEffect, useState } from 'react';
import { readValidClipboardUrl } from '@renderer/lib/urlInput';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUiStore } from '@renderer/stores/uiStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import { useSearchStore } from '@renderer/stores/searchStore';
import type { AppSettings } from '@shared/types';

export async function retryHistoryLink(url: string, settings: AppSettings): Promise<void> {
  useSearchStore.getState().edit(null);
  useUiStore.getState().setActiveExportTarget(null);
  const video = useVideoStore.getState();
  video.setUrl(url);
  await video.retryMetadata(settings);
}

export function commitLink(next: string): void {
  useSearchStore.getState().edit(null);
  const ui = useUiStore.getState();
  if (ui.activeExportTarget?.type !== 'preview') ui.setActiveExportTarget(null);
  const video = useVideoStore.getState();
  const settings = useSettingsStore.getState().settings;
  if (!next) video.clear();
  else if (video.url !== next) video.setUrl(next);
  else if (!video.activeRequestId && !video.metadata && settings)
    void video.fetchMetadata(settings);
}

export function useClipboardUrl(enabled: boolean): {
  clipboardUrl: string | null;
  refreshClipboard: () => Promise<void>;
} {
  const [clipboardUrl, setClipboardUrl] = useState<string | null>(null);
  const refreshClipboard = useCallback(async (): Promise<void> => {
    if (enabled) setClipboardUrl(await readValidClipboardUrl());
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(refreshClipboard, 0);
    window.addEventListener('focus', refreshClipboard);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refreshClipboard);
    };
  }, [enabled, refreshClipboard]);

  return { clipboardUrl, refreshClipboard };
}
