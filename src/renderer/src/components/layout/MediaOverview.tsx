import { Fragment, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { renderFormattedDescription } from '@renderer/lib/descriptionFormatter';
import { readValidClipboardUrl } from '@renderer/lib/urlInput';
import { cn, getSourceUrl } from '@renderer/lib/utils';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import { useMediaOverview } from '@renderer/lib/mediaTabs';
import { useSearchStore } from '@renderer/stores/searchStore';
import { commitLink, useClipboardUrl } from '@renderer/hooks/useMediaLink';
import { useOverviewMedia } from '@renderer/hooks/useSummaryMedia';
import { usePlaylistQueue } from '@renderer/lib/playlistQueue';
import { useActiveExportSettings } from '@renderer/hooks/useActiveExportSettings';
import { PlaylistOverview } from './PlaylistOverview';
import type { VideoMetadata } from '@shared/types';
import { Button } from '../ui/Button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../ui/Empty';
import { Icon } from '../ui/Icon';
import { MediaActions, mediaScrollArea } from '../ui/MediaActions';
import { MediaLink } from '../ui/MediaLink';
import { MediaThumbnail } from '../ui/MediaThumbnail';
import { OverviewQueueAction } from './OverviewQueueAction';

function closeOverview(): void {
  if (document.activeElement?.closest('#media-overview')) {
    document.getElementById('media-overview-toggle')?.focus({ preventScroll: true });
  }
  useMediaOverview.getState().setOpen(false);
}

export function MediaOverview(): React.JSX.Element {
  const { t } = useTranslation();
  const media = useOverviewMedia();
  const { exportSettings } = useActiveExportSettings();
  const selected = useMediaOverview((state) => state.track);
  const track = selected && selected.parentId === media.metadata?.requestId ? selected : undefined;
  const open = useMediaOverview((state) => state.open);
  const compact = useSettingsStore((state) => state.settings?.compactMode);

  useEffect(() => {
    if (!open || compact) return;
    function onKeyDown(event: KeyboardEvent): void {
      if (
        event.key !== 'Escape' ||
        event.isComposing ||
        event.repeat ||
        (event.target instanceof Element &&
          event.target.closest('[role="dialog"], [role="alertdialog"]')) ||
        usePlaylistQueue.getState().review
      )
        return;
      // A thumbnail tooltip can consume Escape. Give search and popovers outside the panel priority.
      const inside = event.target instanceof Element && event.target.closest('#media-overview');
      if (!event.defaultPrevented || inside) closeOverview();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, compact]);

  return (
    <section
      aria-label={t('metadata.overview')}
      className="relative flex size-full min-h-0 flex-col"
    >
      <Button
        type="button"
        autoFocus
        variant="ghost"
        size="icon-sm"
        icon="close"
        aria-label={t('actions.close')}
        className="absolute end-2 top-2 z-10 bg-black/65 text-white hover:bg-black/85 hover:text-white"
        onClick={closeOverview}
      />
      {media.metadata?.playlist ? (
        <>
          <PlaylistOverview
            key={media.metadata.requestId}
            metadata={media.metadata}
            exportSettings={exportSettings}
          />
          {track && (
            <>
              <Button
                icon="arrowLeft"
                variant="ghost"
                size="icon-sm"
                className="absolute start-2 top-2 z-10 bg-black/65 text-white hover:bg-black/85 hover:text-white"
                aria-label={t('playlist.back')}
                tooltip={t('playlist.back')}
                onClick={() => useMediaOverview.getState().setTrack()}
              />
              <MediaDetails metadata={track.metadata} />
              <OverviewQueueAction
                metadata={track.metadata}
                exportSettings={exportSettings}
                track={{ playlist: media.metadata, index: track.index }}
                addTrack={() => {
                  if (media.metadata)
                    usePlaylistQueue
                      .getState()
                      .request(media.metadata, exportSettings, false, track.index, true);
                }}
              />
            </>
          )}
        </>
      ) : media.metadata ? (
        <Fragment
          key={`${media.source}:${media.source === 'preview' ? media.metadata.requestId : media.item.id}`}
        >
          <MediaDetails metadata={media.metadata} />
          <OverviewQueueAction
            metadata={media.metadata}
            exportSettings={exportSettings}
            entry={media.source === 'history' ? media.item : undefined}
            queueItem={media.source === 'queue' ? media.item : undefined}
          />
        </Fragment>
      ) : (
        <EmptyOverview />
      )}
    </section>
  );
}

function MediaDetails({ metadata }: { metadata: VideoMetadata }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <MediaThumbnail metadata={metadata} className="max-h-[45%] border-b [&_img]:object-contain" />
      <div
        className={cn(
          'relative flex min-w-0 shrink-0 flex-col gap-1 p-3',
          metadata.description && 'border-b'
        )}
      >
        <MediaLink
          href={getSourceUrl(metadata)}
          className="line-clamp-2 font-semibold wrap-anywhere"
        >
          {metadata.title}
        </MediaLink>
        <MediaLink href={metadata.uploaderUrl} className="truncate text-xs text-muted-foreground">
          {metadata.uploader ?? t('metadata.unknownUploader')}
        </MediaLink>
      </div>
      {metadata.description && (
        <div
          className={cn(
            mediaScrollArea,
            'p-3 leading-relaxed wrap-anywhere **:select-text [&_a]:text-foreground [&_p]:text-muted-foreground'
          )}
        >
          {renderFormattedDescription(metadata.description)}
        </div>
      )}
    </>
  );
}

function EmptyOverview(): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const error = useVideoStore((state) => state.error);
  const stage = useVideoStore((state) => state.stage);
  const loading = stage === 'fetching_metadata';
  const retry = stage === 'failed';
  const { clipboardUrl } = useClipboardUrl(!loading && !retry);

  async function start(): Promise<void> {
    if (!settings) return;
    if (retry) {
      useSearchStore.getState().edit(null);
      await useVideoStore.getState().retryMetadata(settings);
    } else {
      const url = await readValidClipboardUrl();
      if (url) commitLink(url);
    }
  }

  return (
    <>
      <Empty className="min-h-0 text-muted-foreground" role="status">
        <EmptyHeader className="min-h-0 w-full">
          <EmptyMedia variant="icon">
            <Icon name={loading ? 'spinner' : error ? 'warning' : 'paste'} />
          </EmptyMedia>
          <EmptyTitle className="text-foreground">
            {t(
              loading
                ? 'metadata.fetching'
                : retry
                  ? 'history.status.fetch_failed'
                  : 'metadata.emptyTitle'
            )}
          </EmptyTitle>
          {!loading && (
            <EmptyDescription className="max-w-full overflow-y-auto wrap-anywhere">
              {error || t('metadata.emptySubtitle')}
            </EmptyDescription>
          )}
        </EmptyHeader>
      </Empty>
      {!loading && (
        <MediaActions>
          <Button
            type="button"
            variant="secondary"
            className="bg-foreground/5 text-muted-foreground"
            icon={retry ? 'reload' : 'paste'}
            label={t(retry ? 'queue.actions.retry' : 'actions.pasteToBegin')}
            tooltip={!retry && !clipboardUrl ? t('actions.copyVideoUrlFirst') : undefined}
            disabled={!settings || (!retry && !clipboardUrl)}
            onClick={() => void start()}
          />
        </MediaActions>
      )}
    </>
  );
}
