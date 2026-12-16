import DownloadButton from '@renderer/components/v2/ui/DownloadButton';
import { MediaLink } from '@renderer/components/v2/ui/MediaLink';
import { Progress } from '@renderer/components/v2/ui/Progress';
import { Thumbnail } from '@renderer/components/v2/ui/Thumbnail';
import { getSourceUrl } from '@renderer/lib/utils';
import { useDownloadStore } from '@renderer/stores/downloadStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useMediaOverview } from '@renderer/v2/mediaTabs';
import { useSummaryMedia } from '@renderer/v2/useSummaryMedia';
import React from 'react';
import { useTranslation } from 'react-i18next';

function DownloadProgress(): React.JSX.Element {
  const { t } = useTranslation();
  const downloadStage = useDownloadStore((state) => state.stage);
  const downloadPercent = useDownloadStore((state) => state.progress?.percentage);
  const activeId = useQueueStore((state) => state.activeItemId);
  const queueProgress = useQueueStore((state) =>
    activeId ? state.progressById[activeId] : undefined
  );
  const stage = activeId ? (queueProgress?.stage ?? 'downloading') : downloadStage;
  const percent = activeId ? queueProgress?.percentage : downloadPercent;
  const active = stage === 'downloading' || stage === 'processing';

  return (
    <Progress
      aria-label={t(`download.${stage}`)}
      value={active ? percent : stage === 'completed' ? 100 : 0}
      shimmer={active}
    />
  );
}

export default function BottomBar(): React.JSX.Element {
  const { t } = useTranslation();
  const { open, setOpen } = useMediaOverview();
  const { metadata: summaryMetadata } = useSummaryMedia();

  return (
    <div className="flex flex-col gap-2 p-2">
      <div className="flex items-center gap-2 h-20">
        <button
          type="button"
          id="media-overview-toggle"
          aria-label={t('metadata.overview')}
          aria-expanded={open}
          aria-controls="media-overview"
          className="shrink-0 cursor-pointer rounded-lg outline-none transition-shadow hover:ring-2 hover:ring-foreground/20 focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={() => setOpen(!open)}
        >
          <Thumbnail src={summaryMetadata?.thumbnail} duration={summaryMetadata?.duration} />
        </button>
        <div className="grid grid-rows-[1fr_auto] h-full min-w-0 flex-1 gap-2">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col items-start justify-center ps-1">
              <MediaLink
                href={summaryMetadata ? getSourceUrl(summaryMetadata) : undefined}
                className="mt-2 max-w-full truncate font-semibold"
              >
                {summaryMetadata?.title}
              </MediaLink>
              <MediaLink
                href={summaryMetadata?.uploaderUrl}
                className="max-w-full truncate text-muted-foreground text-sm"
              >
                {summaryMetadata?.uploader}
              </MediaLink>
            </div>
            <DownloadButton />
          </div>
          <DownloadProgress />
        </div>
      </div>
    </div>
  );
}
