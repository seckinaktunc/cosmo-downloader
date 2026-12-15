import { Fragment, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { renderFormattedDescription } from '@renderer/lib/descriptionFormatter';
import { readValidClipboardUrl } from '@renderer/lib/urlInput';
import { getSourceUrl } from '@renderer/lib/utils';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import { useMediaOverview } from '@renderer/v2/mediaTabs';
import { useSearchStore } from '@renderer/v2/searchStore';
import { commitLink, useClipboardUrl } from '@renderer/v2/useMediaLink';
import { useSummaryMedia } from '@renderer/v2/useSummaryMedia';
import type { VideoMetadata } from '../../../../../shared/types';
import { Button } from '../ui/Button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../ui/Empty';
import { Icon } from '../ui/Icon';
import { OverviewQueueAction } from './OverviewQueueAction';
import { OverviewThumbnail } from './OverviewThumbnail';

function closeOverview(): void {
  if (document.activeElement?.closest('#media-overview')) {
    document.getElementById('media-overview-toggle')?.focus({ preventScroll: true });
  }
  useMediaOverview.getState().setOpen(false);
}

export function MediaOverview(): React.JSX.Element {
  const { t } = useTranslation();
  const media = useSummaryMedia();
  const open = useMediaOverview((state) => state.open);
  const compact = useSettingsStore((state) => state.settings?.compactMode);

  useEffect(() => {
    if (!open || compact) return;
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || event.isComposing || event.repeat) return;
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
      {media.metadata ? (
        <Fragment
          key={`${media.source}:${media.source === 'preview' ? media.metadata.requestId : media.item.id}`}
        >
          <MediaDetails metadata={media.metadata} />
          {media.source !== 'queue' && (
            <OverviewQueueAction
              metadata={media.metadata}
              entry={media.source === 'history' ? media.item : undefined}
            />
          )}
        </Fragment>
      ) : (
        <EmptyOverview />
      )}
    </section>
  );
}

function webLink(url?: string): string | undefined {
  return url && /^https?:\/\//i.test(url) ? url : undefined;
}

function MediaDetails({ metadata }: { metadata: VideoMetadata }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <OverviewThumbnail metadata={metadata} />
      <div className="flex min-w-0 shrink-0 flex-col gap-1 p-3">
        <a
          href={webLink(getSourceUrl(metadata))}
          target="_blank"
          rel="noreferrer"
          className="line-clamp-2 font-semibold wrap-anywhere underline-offset-2 select-text [&[href]]:hover:underline"
        >
          {metadata.title}
        </a>
        <a
          href={webLink(metadata.uploaderUrl)}
          target="_blank"
          rel="noreferrer"
          className="truncate text-xs text-muted-foreground underline-offset-2 select-text [&[href]]:hover:underline"
        >
          {metadata.uploader ?? t('metadata.unknownUploader')}
        </a>
      </div>
      <div className="scroll-fade-y min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 leading-relaxed wrap-anywhere [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin] **:select-text [&_a]:text-foreground [&_p]:text-muted-foreground">
        {metadata.description && (
          <div className="border-t py-3">{renderFormattedDescription(metadata.description)}</div>
        )}
      </div>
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
        <div className="flex w-full shrink-0 p-2">
          <Button
            type="button"
            variant="secondary"
            className="min-w-0 flex-1 w-full text-muted-foreground"
            icon={retry ? 'reload' : 'paste'}
            label={t(retry ? 'queue.actions.retry' : 'actions.pasteToBegin')}
            tooltip={!retry && !clipboardUrl ? t('actions.copyVideoUrlFirst') : undefined}
            disabled={!settings || (!retry && !clipboardUrl)}
            onClick={() => void start()}
          />
        </div>
      )}
    </>
  );
}
