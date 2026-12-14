import { Button } from '@renderer/components/v2/ui/Button';
import { ButtonGroup } from '@renderer/components/v2/ui/ButtonGroup';
import DownloadButton from '@renderer/components/v2/ui/DownloadButton';
import { Icon } from '@renderer/components/v2/ui/Icon';
import { Logo, logos, type LogoName } from '@renderer/components/v2/ui/Logo';
import { Progress } from '@renderer/components/v2/ui/Progress';
import { Separator } from '@renderer/components/v2/ui/Separator';
import Thumbnail from '@renderer/components/v2/ui/Thumbnail';
import { useDisplayMetadata } from '@renderer/hooks/useDisplayMetadata';
import { useDownloadStore } from '@renderer/stores/downloadStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import React from 'react';
import { useTranslation } from 'react-i18next';

function isPlatformLogo(name: string): name is Exclude<LogoName, 'cosmo'> {
  return name !== 'cosmo' && Object.hasOwn(logos, name);
}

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
  const metadata = useVideoStore((state) => state.metadata);
  const displayMetadata = useDisplayMetadata();
  const queueItems = useQueueStore((state) => state.items);
  const activeQueueItemId = useQueueStore((state) => state.activeItemId);
  const activeItem = queueItems.find((item) => item.id === activeQueueItemId);
  const summaryMetadata = activeItem?.metadata ?? displayMetadata ?? metadata;
  const platform = summaryMetadata?.platform?.trim();
  const normalizedPlatform = platform?.toLowerCase();
  const platformLogo =
    normalizedPlatform && isPlatformLogo(normalizedPlatform) ? normalizedPlatform : undefined;

  return (
    <div className="flex flex-col gap-2 p-2">
      <div className="flex items-center gap-3 h-20">
        <ButtonGroup className="gap-0!">
          <ButtonGroup orientation="vertical">
            <Button icon="history" variant="outline" size="icon" className="rounded-tr-none" />
            <Button icon="list" variant="outline" size="icon" className="rounded-br-none" />
          </ButtonGroup>
          <Thumbnail
            src={summaryMetadata?.thumbnail}
            duration={summaryMetadata?.duration}
            className="cursor-pointer"
          />
        </ButtonGroup>
        <div className="grid grid-rows-[1fr_auto] h-full w-full gap-2">
          <div className="flex items-center justify-between">
            <div className="flex flex-col items-start justify-center">
              <span className="flex items-center gap-2 font-semibold mt-2">
                {platform && (
                  <>
                    <span role="img" aria-label={platform} title={platform} className="shrink-0">
                      {platformLogo ? (
                        <Logo name={platformLogo} className="size-4" />
                      ) : (
                        <Icon name="world" className="size-4" aria-hidden="true" />
                      )}
                    </span>
                    <Separator orientation="vertical" />
                  </>
                )}
                {summaryMetadata?.title}
              </span>
              <span className="text-foreground/50 text-sm">{summaryMetadata?.uploader}</span>
            </div>
            <DownloadButton />
          </div>
          <DownloadProgress />
        </div>
      </div>
    </div>
  );
}
