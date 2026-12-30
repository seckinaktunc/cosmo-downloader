import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getSourceUrl } from '@renderer/lib/utils';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useMediaOverview } from '@renderer/v2/mediaTabs';
import { usePlaylistQueue } from '@renderer/v2/playlistQueue';
import { isQueueDuplicateCandidate, playlistKey } from '../../../../../shared/playlist';
import type { ExportSettings, VideoMetadata } from '../../../../../shared/types';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { MediaActions, mediaScrollArea } from '../ui/MediaActions';
import { MediaLink } from '../ui/MediaLink';
import { MediaThumbnail } from '../ui/MediaThumbnail';
import { Thumbnail } from '../ui/Thumbnail';

const pageSize = 40;

export function PlaylistOverview({
  metadata,
  exportSettings
}: {
  metadata: VideoMetadata;
  exportSettings: ExportSettings;
}): React.JSX.Element {
  const { t } = useTranslation();
  const entries = metadata.playlist!.entries;
  const [limit, setLimit] = useState(pageSize);
  const more = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const current = useRef<string | undefined>(undefined);
  const [loading, setLoading] = useState<number>();
  const [failure, setFailure] = useState<{ index: number; message: string }>();
  const track = useMediaOverview((state) => state.track);
  const hidden = track?.parentId === metadata.requestId;
  const request = usePlaylistQueue((state) => state.request);
  const busy = usePlaylistQueue((state) => state.busy);
  const queue = useQueueStore((state) => state.items);
  const queued = new Set(
    queue.filter(isQueueDuplicateCandidate).map((item) => playlistKey(getSourceUrl(item.metadata)))
  );

  useEffect(() => {
    if (!more.current || hidden) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setLimit((value) => value + pageSize);
      },
      { root: list.current, rootMargin: '300px' }
    );
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [limit, hidden]);

  useEffect(
    () => () => {
      if (current.current) {
        void window.cosmo.video.cancelMetadata({ requestId: current.current });
        current.current = undefined;
      }
    },
    []
  );

  async function openTrack(index: number): Promise<void> {
    const settings = useSettingsStore.getState().settings;
    const entry = entries[index];
    if (!settings || entry.unavailable || index === loading) return;
    if (current.current) void window.cosmo.video.cancelMetadata({ requestId: current.current });
    const requestId = crypto.randomUUID();
    current.current = requestId;
    setLoading(index);
    setFailure(undefined);
    try {
      const { result, logPath } = await window.cosmo.video.fetchMetadata({
        requestId,
        url: entry.url,
        settings,
        allowPlaylist: false
      });
      if (current.current !== requestId) return;
      if (!result.ok) throw new Error(result.error.message);
      useMediaOverview.getState().setTrack({
        parentId: metadata.requestId,
        index,
        metadata: { ...result.data, fetchLogPath: logPath }
      });
    } catch (cause) {
      if (current.current === requestId)
        setFailure({ index, message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      if (current.current === requestId) {
        current.current = undefined;
        setLoading(undefined);
      }
    }
  }

  return (
    <section className="flex h-full min-h-0 flex-col" hidden={hidden}>
      <MediaThumbnail metadata={metadata} className="max-h-[32%] border-b" />
      <div className="flex shrink-0 flex-col gap-1 border-b p-3">
        <MediaLink
          href={getSourceUrl(metadata)}
          className="line-clamp-2 font-semibold wrap-anywhere"
        >
          {metadata.title}
        </MediaLink>
        <div className="flex gap-1 text-xs text-muted-foreground">
          {metadata.uploader && (
            <>
              <MediaLink className="truncate" href={metadata.uploaderUrl}>
                {metadata.uploader}
              </MediaLink>
              <span>·</span>
            </>
          )}
          <span className="shrink-0">{t('playlist.size', { count: entries.length })}</span>
        </div>
      </div>
      <div ref={list} role="list" aria-label={t('playlist.items')} className={mediaScrollArea}>
        {entries.slice(0, limit).map((entry, index) => (
          <div
            role="listitem"
            key={entry.id}
            className="group/track relative flex min-w-0 items-center border-b hover:bg-foreground/5 focus-within:bg-foreground/5"
          >
            <button
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 p-2 pe-10 text-start focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
              aria-label={entry.title}
              disabled={entry.unavailable}
              onClick={() => void openTrack(index)}
            >
              <Thumbnail size="xs" src={entry.thumbnail} duration={entry.duration} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate font-medium">{entry.title}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {entry.unavailable
                    ? t('playlist.unavailable')
                    : (entry.uploader ?? metadata.uploader ?? t('metadata.unknownUploader'))}
                </span>
                {failure?.index === index && (
                  <span role="alert" className="text-xs text-destructive wrap-anywhere">
                    {failure.message}
                  </span>
                )}
              </span>
            </button>
            {loading === index ? (
              <Icon name="spinner" className="absolute end-3 size-4" />
            ) : (
              !entry.unavailable && (
                <>
                  {queued.has(playlistKey(entry.url)) && (
                    <Icon
                      name="check"
                      className="pointer-events-none absolute end-3 size-4 text-muted-foreground group-focus-within/track:hidden group-hover/track:hidden"
                    />
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="plus"
                    className="absolute end-2 opacity-0 group-focus-within/track:opacity-100 group-hover/track:opacity-100"
                    aria-label={t('playlist.addNamed', { title: entry.title })}
                    tooltip={t('playlist.add')}
                    disabled={busy}
                    onClick={() => request(metadata, exportSettings, false, index)}
                  />
                </>
              )
            )}
          </div>
        ))}
        {limit < entries.length && <div ref={more} className="h-1" />}
      </div>
      <MediaActions>
        <Button
          variant="secondary"
          icon="playlistAdd"
          className="bg-foreground/5 text-muted-foreground"
          disabled={!entries.length || busy}
          label={t('playlist.addAll')}
          onClick={() => request(metadata, exportSettings)}
        />
      </MediaActions>
    </section>
  );
}
