import { formatPercent } from '@renderer/lib/formatters';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useQueueViewport } from '@renderer/hooks/useQueueViewport';
import { useMediaSelection, type MediaSelection } from '@renderer/hooks/useMediaSelection';
import { useTranslation } from 'react-i18next';
import { movePendingItems } from '@shared/queueModel';
import type { QueueItem } from '@shared/types';
import { Button } from '../ui/Button';
import { MediaList, MediaRow } from '../ui/MediaList';
import { Sortable, type SortableRow } from '../ui/Sortable';

function QueueRow({
  item,
  selection,
  index,
  sortable
}: {
  item: QueueItem;
  selection: MediaSelection;
  index: number;
  sortable: SortableRow;
}): React.JSX.Element {
  const { t } = useTranslation();
  const running = item.status === 'active';
  const progress = useQueueStore((state) => state.progressById[item.id]) ?? item.progress;
  const percent = running && formatPercent(progress?.percentage);
  const retry = item.status === 'failed' || item.status === 'cancelled' || item.status === 'paused';
  return (
    <MediaRow
      item={item}
      selection={selection}
      position={index + 1}
      sortable={sortable}
      status={
        percent ? t('queue.status.activePercent', { percent }) : t(`queue.status.${item.status}`)
      }
      running={running}
      progress={progress}
      onRemove={() =>
        running
          ? useQueueStore.getState().skipActive(item.id)
          : useQueueStore.getState().remove(item.id)
      }
    >
      {retry && (
        <Button
          variant="ghost"
          size="icon-sm"
          icon="reload"
          tooltip={t('queue.actions.retry')}
          aria-label={t('queue.actions.retry')}
          onClick={() => void useQueueStore.getState().retry(item.id)}
        />
      )}
    </MediaRow>
  );
}

export function Queue(): React.JSX.Element {
  const items = useQueueStore((state) => state.items);
  const error = useQueueStore((state) => state.error);
  const clear = useQueueStore((state) => state.clear);
  const removeMany = useQueueStore((state) => state.removeMany);
  const moveMany = useQueueStore((state) => state.moveMany);
  const selection = useMediaSelection('queue', items);
  const { list, viewport } = useQueueViewport(items.length);

  return (
    <MediaList
      listRef={list}
      selection={selection}
      empty={!items.length}
      error={error}
      canClear={items.some((item) => item.status !== 'active')}
      onClear={clear}
      onDelete={removeMany}
    >
      <Sortable
        viewport={viewport}
        current={selection.activeId}
        items={items}
        selectedIds={selection.selectedIds}
        canMove={(item) => item.status === 'pending'}
        previewMove={movePendingItems}
        onMove={moveMany}
      >
        {(item, index, sortable) => (
          <QueueRow item={item} index={index} sortable={sortable} selection={selection} />
        )}
      </Sortable>
    </MediaList>
  );
}
