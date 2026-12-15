import { formatPercent, formatTransferDetail } from '@renderer/lib/formatters';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useMediaSelection, type MediaSelection } from '@renderer/v2/useMediaSelection';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { movePendingItems } from '../../../../../shared/queueModel';
import type { QueueItem } from '../../../../../shared/types';
import { Button } from '../ui/Button';
import { MediaList, MediaRow } from '../ui/MediaList';
import { Sortable } from '../ui/Sortable';

function QueueRow({
  item,
  selection,
  index,
  handle
}: {
  item: QueueItem;
  selection: MediaSelection;
  index: number;
  handle: ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const running = item.status === 'active';
  const progress = useQueueStore((state) => state.progressById[item.id]) ?? item.progress;
  const percent = running && formatPercent(progress?.percentage);
  const retry = item.status === 'failed' || item.status === 'cancelled' || item.status === 'paused';
  const { outputFormat, resolution } = item.exportSettings;
  const format = [outputFormat.toUpperCase(), resolution !== 'auto' && `${resolution}p`]
    .filter(Boolean)
    .join(' · ');
  return (
    <MediaRow
      item={item}
      selection={selection}
      position={index + 1}
      handle={handle}
      status={
        percent ? t('queue.status.activePercent', { percent }) : t(`queue.status.${item.status}`)
      }
      detail={running ? formatTransferDetail(progress) || format : format}
      progress={progress?.percentage}
      onRemove={() =>
        running ? useQueueStore.getState().skipActive() : useQueueStore.getState().remove(item.id)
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
  const { t } = useTranslation();
  const items = useQueueStore((state) => state.items);
  const error = useQueueStore((state) => state.error);
  const clear = useQueueStore((state) => state.clear);
  const removeMany = useQueueStore((state) => state.removeMany);
  const moveMany = useQueueStore((state) => state.moveMany);
  const selection = useMediaSelection('queue', items);

  return (
    <MediaList
      selection={selection}
      empty={!items.length}
      error={error}
      canClear={items.some((item) => item.status !== 'active')}
      onClear={clear}
      onDelete={removeMany}
    >
      <Sortable
        items={items}
        selectedIds={selection.selectedIds}
        canMove={(item) => item.status === 'pending'}
        handleLabel={(item) => t('queue.actions.reorder', { title: item.metadata.title })}
        previewMove={movePendingItems}
        onMove={moveMany}
      >
        {(item, index, handle) => (
          <QueueRow item={item} index={index} handle={handle} selection={selection} />
        )}
      </Sortable>
    </MediaList>
  );
}
