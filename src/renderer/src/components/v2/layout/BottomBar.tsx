import DownloadButton from '@renderer/components/v2/ui/DownloadButton';
import { DownloadProgressBar } from '@renderer/components/v2/ui/DownloadProgressBar';
import { MediaLink } from '@renderer/components/v2/ui/MediaLink';
import { MediaThumbnail } from '@renderer/components/v2/ui/MediaThumbnail';
import { Thumbnail } from '@renderer/components/v2/ui/Thumbnail';
import { cn, getSourceUrl } from '@renderer/lib/utils';
import { useVideoStore } from '@renderer/stores/videoStore';
import { useMediaOverview } from '@renderer/v2/mediaTabs';
import { useSummaryMedia } from '@renderer/v2/useSummaryMedia';
import { useTranslation } from 'react-i18next';
import { CompactExportControls } from './CompactExportControls';

function CompactStatus(): React.JSX.Element | null {
  const { t } = useTranslation();
  const stage = useVideoStore((state) => state.stage);
  const error = useVideoStore((state) => state.error);
  if (stage === 'fetching_metadata') return <span role="status">{t('search.fetching')}</span>;
  if (stage === 'failed') {
    return (
      <span role="alert" title={error} className="max-w-full truncate text-sm text-destructive">
        {error || t('history.status.fetch_failed')}
      </span>
    );
  }
  return null;
}

export default function BottomBar({ compact = false }: { compact?: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const { open, setOpen } = useMediaOverview();
  const { metadata } = useSummaryMedia();

  return (
    <div className={cn('flex items-center gap-2 p-2', compact && 'border-t')}>
      {compact ? (
        metadata ? (
          <MediaThumbnail
            key={metadata.requestId}
            metadata={metadata}
            className="h-20 w-auto overflow-hidden rounded-lg border"
          />
        ) : (
          <Thumbnail />
        )
      ) : (
        <button
          type="button"
          id="media-overview-toggle"
          aria-label={t('metadata.overview')}
          aria-expanded={open}
          aria-controls="media-overview"
          className="shrink-0 cursor-pointer rounded-lg outline-none transition-shadow hover:ring-2 hover:ring-foreground/20 focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={() => setOpen(!open)}
        >
          <Thumbnail src={metadata?.thumbnail} duration={metadata?.duration} />
        </button>
      )}
      <div className="grid h-20 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[1fr_auto] gap-x-3 gap-y-2">
        <div className="col-start-1 pt-2 row-start-1 flex min-w-0 flex-col items-start self-center ps-1">
          {compact && !metadata && <CompactStatus />}
          <MediaLink
            href={metadata ? getSourceUrl(metadata) : undefined}
            className="max-w-full truncate font-medium"
          >
            {metadata?.title}
          </MediaLink>
          <MediaLink
            href={metadata?.uploaderUrl}
            className="max-w-full truncate text-sm text-muted-foreground"
          >
            {metadata?.uploader}
          </MediaLink>
        </div>
        {compact ? (
          <div
            role="group"
            aria-label={t('exportSettings.title')}
            className="grid h-16 shrink-0 grid-cols-[2rem_auto] grid-rows-1 overflow-hidden rounded-md border [&_button]:h-full [&_button]:rounded-none [&_button]:border-0 [&_button]:focus-visible:ring-inset [&_button]:active:translate-y-0!"
          >
            <CompactExportControls />
            <DownloadButton compact />
          </div>
        ) : (
          <DownloadButton />
        )}
        <div className="col-span-2 col-start-1 row-start-2">
          <DownloadProgressBar />
        </div>
      </div>
    </div>
  );
}
