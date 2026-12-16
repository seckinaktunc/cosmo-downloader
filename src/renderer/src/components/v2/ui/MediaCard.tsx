import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBytes, formatTransferDetail } from '@renderer/lib/formatters';
import { getSourceUrl } from '@renderer/lib/utils';
import { estimateFileSize, mediaTimestamp } from '@renderer/v2/lib/mediaDetails';
import { linkLogo } from '@renderer/v2/lib/searchInput';
import { isAudioOnlyFormat } from '../../../../../shared/formatOptions';
import type {
  DownloadHistoryEntry,
  DownloadProgress,
  QueueItem
} from '../../../../../shared/types';
import { Icon } from './Icon';
import { Logo } from './Logo';
import { MediaLink } from './MediaLink';
import { Separator } from './Separator';
import { Thumbnail } from './Thumbnail';

type MediaCardProps = {
  item: DownloadHistoryEntry | QueueItem;
  progress?: DownloadProgress;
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

export function MediaCard({ item, progress, children }: MediaCardProps): React.JSX.Element {
  const { t } = useTranslation();
  const { metadata, exportSettings, error } = item;
  const source = getSourceUrl(metadata);
  const logo = linkLogo(metadata.url) ?? linkLogo(source);
  const { outputFormat, resolution } = exportSettings;
  const showResolution = !isAudioOnlyFormat(outputFormat) && resolution !== 'auto';
  const downloaded = item.status === 'completed';
  const estimatedBytes = downloaded
    ? undefined
    : (estimateFileSize(metadata, exportSettings) ?? progress?.totalBytes);
  const dateLabel = downloaded
    ? t('metadata.downloadedAt')
    : item.status === 'fetch_failed'
      ? t('metadata.fetchAttemptedAt')
      : t('metadata.fetchedAt');
  const transfer = formatTransferDetail(progress);

  return (
    <>
      <div className="relative">
        <Thumbnail
          src={metadata.thumbnail}
          duration={metadata.duration}
          className="h-auto w-full rounded-none border-0"
        />
        <div className="absolute end-2 top-2 flex rounded-md bg-black/75 text-white empty:hidden [&_button:hover]:bg-white/15">
          {children}
        </div>
      </div>
      <div className="space-y-1 p-3">
        <div className="flex items-center gap-2">
          {logo ? (
            <Logo name={logo} className="size-5 shrink-0" />
          ) : (
            <Icon name="world" className="size-5 shrink-0 text-muted-foreground" />
          )}
          <Separator orientation="vertical" className="my-auto h-4" />
          <MediaLink href={source} className="line-clamp-3 font-semibold wrap-anywhere">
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
      <dl className="grid grid-cols-2 divide-x text-xs">
        <div className="space-y-1 p-3">
          <dt className="text-muted-foreground">{t('metadata.format')}</dt>
          <dd className="font-medium">
            {outputFormat.toUpperCase()}
            {showResolution && ` · ${resolution}p`}
          </dd>
        </div>
        <div className="space-y-1 p-3">
          <dt className="text-muted-foreground">{t('metadata.fileSize')}</dt>
          <dd className="font-medium">
            {downloaded ? (
              <DownloadedFileSize entryId={item.id} />
            ) : estimatedBytes ? (
              `≈ ${formatBytes(estimatedBytes)}`
            ) : (
              '—'
            )}
          </dd>
        </div>
      </dl>
      {error && (
        <p className="max-h-28 overflow-y-auto border-t p-3 text-xs wrap-anywhere text-destructive select-text">
          {error}
        </p>
      )}
      <p className="truncate border-t p-3 text-xs text-muted-foreground">
        {dateLabel}{' '}
        <span className="font-medium text-foreground">
          <MediaDate item={item} includeTime />
        </span>
      </p>
    </>
  );
}
