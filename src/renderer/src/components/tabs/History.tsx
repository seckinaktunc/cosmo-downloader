import { Fragment, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { getHistoryQueueAction } from '@shared/historyEntryCapabilities';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useQueueViewport } from '@renderer/hooks/useQueueViewport';
import { visibleQueueRows } from '@renderer/lib/queueWindow';
import { historyRows } from '@renderer/lib/mediaTabs';
import { useMediaSelection } from '@renderer/hooks/useMediaSelection';
import { usePlaylistQueue } from '@renderer/lib/playlistQueue';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { MediaList, MediaRow } from '../ui/MediaList';

export function History(): React.JSX.Element {
  const { t } = useTranslation();
  const history = useHistoryStore();
  const queue = useQueueStore((state) => state.items);
  const activeIds = new Set(
    queue.filter((item) => item.status === 'active').map((item) => item.id)
  );
  const selection = useMediaSelection('history', history.entries);
  const { markOpened, loadedCount, totalCount, loadMore, isLoadingMore, error } = history;
  const more = useRef<HTMLDivElement>(null);
  const hasMore = loadedCount < totalCount;
  const entries = historyRows(
    history.entries,
    loadedCount,
    selection.activeId,
    selection.selectedIds
  );

  const { list, viewport } = useQueueViewport(entries.length);
  const rows = visibleQueueRows(entries, viewport, () => true, selection.activeId);

  useEffect(markOpened, [markOpened]);

  useEffect(() => {
    if (!more.current || !hasMore || isLoadingMore || error) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void loadMore();
    });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [error, hasMore, isLoadingMore, loadMore, loadedCount]);

  return (
    <MediaList
      listRef={list}
      selection={selection}
      empty={totalCount === 0}
      loading={history.isLoadingInitial}
      error={error}
      onClear={history.clear}
      onDelete={history.removeMany}
    >
      {rows.map((index, slot) => {
        const entry = entries[index];
        const gap = index - (rows[slot - 1] ?? -1) - 1;
        const action = getHistoryQueueAction(entry.status);
        const label = entry.metadata.playlist
          ? t('playlist.addAll')
          : action === 'download'
            ? t('queue.add')
            : t('history.actions.requeue');
        const running =
          entry.status === 'started' && !!entry.queueItemId && activeIds.has(entry.queueItemId);
        return (
          <Fragment key={entry.id}>
            {gap > 0 && <div aria-hidden="true" style={{ height: gap * viewport.height }} />}
            <div
              role="listitem"
              data-history-id={entry.id}
              aria-posinset={index + 1}
              aria-setsize={totalCount}
            >
              <MediaRow
                item={entry}
                selection={selection}
                status={t(`history.status.${entry.status}`)}
                running={running}
                onRemove={() => history.remove(entry.id)}
              >
                {entry.outputPath && (
                  <>
                    <Button
                      icon="play"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('history.actions.openMedia')}
                      tooltip={t('history.actions.openMedia')}
                      onClick={() => void history.openMedia(entry.id)}
                    />
                    <Button
                      icon="folderOpen"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('history.actions.openFolder')}
                      tooltip={t('history.actions.openFolder')}
                      onClick={() => void history.openFolder(entry.id)}
                    />
                  </>
                )}
                {action && (
                  <Button
                    icon="add"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={label}
                    tooltip={label}
                    onClick={() =>
                      entry.metadata.playlist
                        ? usePlaylistQueue.getState().request(entry.metadata, entry.exportSettings)
                        : void history.requeue(entry.id)
                    }
                  />
                )}
              </MediaRow>
            </div>
          </Fragment>
        );
      })}
      {hasMore && (
        <div ref={more} className="flex h-8 items-center justify-center text-muted-foreground">
          {isLoadingMore && <Icon name="spinner" />}
        </div>
      )}
    </MediaList>
  );
}
