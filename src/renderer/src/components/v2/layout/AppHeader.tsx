import { Button } from '@renderer/components/v2/ui/Button';
import DownloadButton from '@renderer/components/v2/ui/DownloadButton';
import { Icon } from '@renderer/components/v2/ui/Icon';
import { InputGroup, InputGroupAddon } from '@renderer/components/v2/ui/InputGroup';
import Thumbnail from '@renderer/components/v2/ui/Thumbnail';
import { UrlInput } from '@renderer/components/v2/ui/UrlInput';
import { useDisplayMetadata } from '@renderer/hooks/useDisplayMetadata';
import { getMetadataAutoFetchKey } from '@renderer/lib/metadataAutoFetch';
import { readValidClipboardUrl } from '@renderer/lib/urlInput';
import { useDownloadStore } from '@renderer/stores/downloadStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import { cn } from 'cn';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export default function AppHeader(): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const url = useVideoStore((state) => state.url);
  const setUrl = useVideoStore((state) => state.setUrl);
  const clear = useVideoStore((state) => state.clear);
  const fetchMetadata = useVideoStore((state) => state.fetchMetadata);
  const stage = useVideoStore((state) => state.stage);
  const resetDownload = useDownloadStore((state) => state.reset);
  const activeQueueItemId = useQueueStore((state) => state.activeItemId);
  const updateSettings = useSettingsStore((state) => state.update);
  const environment = useSettingsStore((state) => state.environment);
  const [clipboardUrl, setClipboardUrl] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const latestSettingsRef = useRef(settings);
  const metadataAutoFetchKey = getMetadataAutoFetchKey(url, settings);
  const metadata = useVideoStore((state) => state.metadata);
  const displayMetadata = useDisplayMetadata();
  const queueItems = useQueueStore((state) => state.items);
  const activeItem = queueItems.find((item) => item.id === activeQueueItemId);
  const summaryMetadata = activeItem?.metadata ?? displayMetadata ?? metadata;
  const isMac = environment?.platform === 'darwin';
  const isWindows = environment?.platform === 'win32';
  const compactMode = settings?.compactMode ?? false;

  const refreshClipboardUrl = useCallback(async (): Promise<string | null> => {
    if (url.trim().length > 0) {
      setClipboardUrl(null);
      return null;
    }

    const nextClipboardUrl = await readValidClipboardUrl();
    setClipboardUrl(nextClipboardUrl);
    return nextClipboardUrl;
  }, [url]);

  useEffect(() => {
    latestSettingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    if (!isWindows) return;
    return window.cosmo.window.onTitleBarMouseDown(() => urlInputRef.current?.blur());
  }, [isWindows]);

  useEffect(() => {
    if (!metadataAutoFetchKey) return;

    const timer = window.setTimeout(() => {
      const latestSettings = latestSettingsRef.current;
      if (latestSettings) {
        void fetchMetadata(latestSettings);
      }
    }, 600);

    return () => window.clearTimeout(timer);
  }, [fetchMetadata, metadataAutoFetchKey]);

  useEffect(() => {
    const refresh = (): void => {
      void refreshClipboardUrl();
    };
    const timer = window.setTimeout(refresh, 0);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [refreshClipboardUrl]);

  const handleUrlChange = (nextUrl: string): void => {
    setUrl(nextUrl);
    if (!activeQueueItemId) {
      resetDownload();
    }
  };

  const handleClear = (): void => {
    clear();
    if (!activeQueueItemId) resetDownload();
  };

  const handlePaste = async (): Promise<void> => {
    const nextClipboardUrl = clipboardUrl ?? (await refreshClipboardUrl());
    if (!nextClipboardUrl) return;

    handleUrlChange(nextClipboardUrl);
  };

  const handleSearchAction = (): void => {
    if (url.trim().length > 0) {
      handleClear();
      return;
    }

    void handlePaste();
  };

  const toggleAlwaysOnTop = async (): Promise<void> => {
    if (!settings) return;

    const alwaysOnTop = !settings.alwaysOnTop;
    const result = await window.cosmo.window.setAlwaysOnTop(alwaysOnTop);
    if (result.ok) await updateSettings({ alwaysOnTop });
  };

  const toggleCompactMode = async (): Promise<void> => {
    if (!settings) return;
    const compactMode = !settings.compactMode;
    await updateSettings({ compactMode });
  };

  const actionIcon =
    stage === 'fetching_metadata'
      ? 'spinner'
      : url.trim().length > 0
        ? 'close'
        : clipboardUrl
          ? 'paste'
          : 'search';
  const actionLabel =
    url.trim().length > 0
      ? t('actions.clear')
      : clipboardUrl
        ? t('actions.paste')
        : t('search.action');

  return (
    <header
      className={cn(
        'grid h-[64px] items-center p-2',
        // Without native caption events, let the first click reach the focused input's document.
        !isWindows && 'group/titlebar has-[input:focus]:no-drag',
        compactMode
          ? isMac
            ? 'no-drag grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-2'
            : 'no-drag grid-cols-[auto_minmax(0,1fr)_1.5rem] gap-2'
          : 'drag grid-cols-[1fr_3fr_1fr] justify-center'
      )}
      style={
        compactMode
          ? {
              paddingLeft: isMac ? 104 : 'calc(env(titlebar-area-x, 0px) + 8px)',
              paddingRight: isMac
                ? 8
                : 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, calc(100vw - 138px)) + 8px)'
            }
          : undefined
      }
      aria-label="Window title bar"
    >
      <div
        className={cn(
          'flex items-center text-muted-foreground',
          !compactMode && 'col-start-1!',
          compactMode && 'row-start-1',
          isMac ? 'col-start-3 flex-row-reverse' : 'col-start-1'
        )}
      >
        <Button
          icon={settings?.alwaysOnTop ? 'pinFilled' : 'pin'}
          size="icon"
          variant="ghost"
          tooltip={t('actions.pin')}
          onClick={() => void toggleAlwaysOnTop()}
          className="no-drag"
        />
        <Button
          icon={settings?.compactMode ? 'expanded' : 'compact'}
          size="icon"
          variant="ghost"
          tooltip="Compact mode"
          aria-label="Compact mode"
          aria-pressed={settings?.compactMode ?? false}
          disabled={!settings}
          onClick={() => void toggleCompactMode()}
          className="no-drag"
        />
      </div>
      <div className="col-start-2 row-start-1 flex h-full min-w-0">
        {compactMode && (
          <Thumbnail
            src={summaryMetadata?.thumbnail}
            duration={summaryMetadata?.duration}
            className="h-12 rounded-e-none"
          />
        )}
        <InputGroup
          className={cn(
            'no-drag select-text w-full h-full bg-foreground/5!',
            compactMode && 'rounded-s-none rounded-e-none border-x-0'
          )}
        >
          <UrlInput
            ref={urlInputRef}
            id="inline-end-input"
            type="url"
            placeholder={t('search.placeholder')}
            value={url}
            onChange={(event) => handleUrlChange(event.currentTarget.value)}
            aria-label={t('search.placeholder')}
            onFocus={() => void refreshClipboardUrl()}
          />
          <InputGroupAddon align="inline-end" className="p-0 px-2">
            <Button
              icon={stage === 'fetching_metadata' ? 'spinner' : actionIcon}
              size="icon"
              variant="ghost"
              onClick={handleSearchAction}
              tooltip={actionLabel}
              aria-label={actionLabel}
            />
          </InputGroupAddon>
        </InputGroup>
        {compactMode && <DownloadButton compact />}
      </div>
      {compactMode && (
        <div
          data-slot="window-drag-handle"
          title="Drag window"
          aria-hidden="true"
          className={cn(
            'drag row-start-1 flex h-full items-center justify-center text-muted-foreground/50 group-has-[input:focus]/titlebar:no-drag',
            isMac ? 'col-start-1' : 'col-start-3'
          )}
        >
          <Icon name="move" className="size-4" />
        </div>
      )}
    </header>
  );
}
