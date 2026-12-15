import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { getHistoryQueueAction } from '@renderer/lib/historyEntryActions';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { historyRows } from '@renderer/v2/mediaTabs';
import { useMediaSelection } from '@renderer/v2/useMediaSelection';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { MediaList, MediaRow } from '../ui/MediaList';

export function History(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const history = useHistoryStore();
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
  const date = new Intl.DateTimeFormat(i18n.language.replace('_', '-'), {
    dateStyle: 'medium',
    timeStyle: 'short'
  });

  useEffect(markOpened, [markOpened]);

  useEffect(() => {
    if (!more.current || !hasMore || isLoadingMore || error) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void loadMore();
    });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [error, hasMore, isLoadingMore, loadMore, loadedCount]);

  async function enqueue(id: string): Promise<void> {
    await history.flushExportSettingsSaves();
    await history.requeue(id);
  }

  return (
    <MediaList
      selection={selection}
      empty={totalCount === 0}
      loading={history.isLoadingInitial}
      error={error}
      onClear={history.clear}
      onDelete={history.removeMany}
    >
      {entries.map((entry) => {
        const action = getHistoryQueueAction(entry.status);
        const label = action === 'download' ? t('queue.add') : t('history.actions.requeue');
        const timestamp = Date.parse(entry.createdAt);
        return (
          <div key={entry.id} role="listitem">
            <MediaRow
              item={entry}
              selection={selection}
              status={t(`history.status.${entry.status}`)}
              detail={Number.isFinite(timestamp) ? date.format(timestamp) : ''}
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
                  onClick={() => void enqueue(entry.id)}
                />
              )}
            </MediaRow>
          </div>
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
