import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { transferStage } from '@renderer/lib/downloadProgress';
import { formatBytes, formatTransferDetail } from '@renderer/lib/formatters';
import { cn, getSourceUrl } from '@renderer/lib/utils';
import { estimateFileSize, mediaTimestamp } from '@renderer/lib/mediaDetails';
import { linkLogo } from '@renderer/lib/searchInput';
import { isAudioOnlyFormat } from '@shared/formatOptions';
import type { DownloadHistoryEntry, DownloadProgress, QueueItem } from '@shared/types';
import { Icon, type IconName } from './Icon';
import { Logo } from './Logo';
import { MediaLink } from './MediaLink';
import { MediaThumbnail } from './MediaThumbnail';
import { Separator } from './Separator';
import { Tooltip, TooltipContent, TooltipTrigger } from './Tooltip';

type MediaCardProps = {
  item: DownloadHistoryEntry | QueueItem;
  progress?: DownloadProgress;
  compact?: boolean;
  progressFooter?: ReactNode;
  children?: ReactNode;
};

export function MediaDate({
  item,
  includeTime = false
}: {
  item: MediaCardProps['item'];
  includeTime?: boolean;
}): React.JSX.Element {
  const { i18n } = useTranslation();
  const timestamp = mediaTimestamp(item);
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return <>—</>;

  return (
    <time dateTime={timestamp}>
      {date.toLocaleString(i18n.language.replace('_', '-'), {
        dateStyle: 'medium',
        timeStyle: includeTime ? 'short' : undefined
      })}
    </time>
  );
}

function DownloadedFileSize({ entryId }: { entryId: string }): React.JSX.Element {
  const [bytes, setBytes] = useState<number>();

  useEffect(() => {
    let active = true;
    void window.cosmo.history
      .getFileSize({ entryId })
      .then((result) => {
        if (active && result.ok && result.data != null) setBytes(result.data);
      })
      .catch(() => {
        // Keep the placeholder if the file is unavailable.
      });
    return () => {
      active = false;
    };
  }, [entryId]);

  return <>{formatBytes(bytes) || '—'}</>;
}

function MediaDetail({
  icon,
  label,
  children
}: {
  icon: IconName;
  label: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <dl className="flex min-w-0 items-center gap-2 p-3 text-xs">
      <Tooltip>
        <TooltipTrigger asChild>
          <dt
            aria-label={label}
            className="shrink-0 cursor-help text-muted-foreground hover:text-foreground"
          >
            <Icon name={icon} className="size-4" aria-hidden="true" />
          </dt>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <dd className="truncate font-medium">{children}</dd>
    </dl>
  );
}

export function MediaCard({
  item,
  progress,
  compact = false,
  progressFooter,
  children
}: MediaCardProps): React.JSX.Element {
  const { t } = useTranslation();
  const { metadata, exportSettings, error } = item;
  const source = getSourceUrl(metadata);
  const logo = linkLogo(metadata.url) ?? linkLogo(source);
  const { outputFormat, resolution } = exportSettings;
  const audioOnly = isAudioOnlyFormat(outputFormat);
  const downloaded = item.status === 'completed';
  const estimate = useMemo(
    () => (downloaded ? undefined : estimateFileSize(metadata, exportSettings)),
    [downloaded, metadata, exportSettings]
  );
  const estimatedBytes = estimate ?? progress?.totalBytes;
  const dateLabel = downloaded
    ? t('metadata.downloadedAt')
    : item.status === 'fetch_failed'
      ? t('metadata.fetchAttemptedAt')
      : t('metadata.fetchedAt');
  const transfer =
    !progressFooter &&
    (formatTransferDetail(progress) ||
      (progress?.stage === 'downloading' && t(`download.${transferStage(progress)}`)));

  return (
    <>
      <div className={compact ? 'grid grid-cols-[10rem_minmax(0,1fr)]' : 'contents'}>
        <MediaThumbnail metadata={metadata} className={compact ? 'row-span-3' : undefined}>
          <div className="absolute end-2 top-2 flex rounded-md bg-black/75 text-white empty:hidden [&_button:hover]:bg-white/15 [&_button:hover]:text-white">
            {children}
          </div>
        </MediaThumbnail>
        <div className={cn('space-y-1 p-3', compact && 'py-2')}>
          <div className="flex items-center gap-2">
            {logo ? (
              <Logo name={logo} className="size-5 shrink-0" />
            ) : (
              <Icon name="world" className="size-5 shrink-0 text-muted-foreground" />
            )}
            <Separator orientation="vertical" className="my-auto h-4" />
            <MediaLink
              href={source}
              className={cn(
                compact ? 'truncate' : 'line-clamp-3 wrap-anywhere',
                progressFooter ? 'font-medium' : 'font-semibold'
              )}
            >
              {metadata.title}
            </MediaLink>
          </div>
          <MediaLink
            href={metadata.uploaderUrl}
            className="block truncate text-xs text-muted-foreground"
          >
            {metadata.uploader || t('metadata.unknownUploader')}
          </MediaLink>
          {transfer && <p className="text-xs text-muted-foreground">{transfer}</p>}
        </div>
        <Separator />
        <div className={cn('grid grid-cols-2 divide-x', compact && '[&>dl]:py-2')}>
          <MediaDetail icon={audioOnly ? 'music' : 'video'} label={t('metadata.format')}>
            {outputFormat.toUpperCase()}
            {!audioOnly && resolution !== 'auto' && ` · ${resolution}p`}
          </MediaDetail>
          <MediaDetail
            icon="database"
            label={t(downloaded ? 'metadata.fileSize' : 'metadata.estimatedSize')}
          >
            {downloaded ? (
              <DownloadedFileSize entryId={item.id} />
            ) : estimatedBytes ? (
              `≈ ${formatBytes(estimatedBytes)}`
            ) : (
              '—'
            )}
          </MediaDetail>
        </div>
      </div>
      {error && (
        <p className="max-h-28 overflow-y-auto border-t p-3 text-xs wrap-anywhere text-destructive select-text">
          {error}
        </p>
      )}
      <Separator />
      {progressFooter ?? (
        <MediaDetail icon="calendarTime" label={dateLabel}>
          <MediaDate item={item} includeTime />
        </MediaDetail>
      )}
    </>
  );
}
