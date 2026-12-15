import { Badge } from '@renderer/components/v2/ui/Badge';
import DownloadButton from '@renderer/components/v2/ui/DownloadButton';
import { Progress } from '@renderer/components/v2/ui/Progress';
import { Thumbnail } from '@renderer/components/v2/ui/Thumbnail';
import { useDownloadStore } from '@renderer/stores/downloadStore';
import { useQueueStore } from '@renderer/stores/queueStore';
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
  const media = useSummaryMedia();
  const { metadata: summaryMetadata } = media;
  const showStatus = media.source === 'history' || (media.source === 'queue' && !media.active);

  return (
    <div className="flex flex-col gap-2 p-2">
      <div className="flex items-center gap-2 h-20">
        <Thumbnail src={summaryMetadata?.thumbnail} duration={summaryMetadata?.duration} />
        <div className="grid grid-rows-[1fr_auto] h-full min-w-0 flex-1 gap-2">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col items-start justify-center ps-1">
              <span className="flex max-w-full items-center gap-2 font-semibold mt-2">
                <span className="truncate">{summaryMetadata?.title}</span>
                {showStatus && (
                  <Badge
                    variant="outline"
                    label={t(`${media.source}.status.${media.item.status}`)}
                  />
                )}
              </span>
              <span className="max-w-full truncate text-foreground/50 text-sm">
                {summaryMetadata?.uploader}
              </span>
            </div>
            <DownloadButton />
          </div>
          <DownloadProgress />
        </div>
      </div>
    </div>
  );
}
