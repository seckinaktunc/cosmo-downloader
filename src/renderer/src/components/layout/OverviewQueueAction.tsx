import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUiStore } from '@renderer/stores/uiStore';
import { matchingQueueItem } from '@renderer/lib/playlistQueue';
import type { DownloadHistoryEntry, QueueItem, VideoMetadata } from '@shared/types';
import { Button } from '../ui/Button';
import { ButtonGroup } from '../ui/ButtonGroup';
import { MediaActions } from '../ui/MediaActions';

type OverviewQueueActionProps = {
  metadata: VideoMetadata;
  entry?: DownloadHistoryEntry;
  queueItem?: QueueItem;
  addTrack?: () => void;
};

export function OverviewQueueAction({
  metadata,
  entry,
  queueItem,
  addTrack
}: OverviewQueueActionProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const queued = useQueueStore((state) =>
    matchingQueueItem(
      state.items,
      metadata,
      queueItem?.id ?? (entry?.status === 'started' ? entry.queueItemId : undefined)
    )
  );
  const [pending, setPending] = useState<'add' | 'remove'>();
  const [error, setError] = useState<string>();

  async function act(action: 'add' | 'remove'): Promise<void> {
    if (!settings || pending) return;
    setPending(action);
    setError(undefined);
    try {
      const queue = useQueueStore.getState();
      if (action === 'remove') {
        if (queued && queued.status !== 'active') await queue.remove(queued.id);
      } else if (addTrack) {
        addTrack();
        return;
      } else if (entry) {
        const history = useHistoryStore.getState();
        if (!(await history.requeue(entry.id))) setError(useHistoryStore.getState().error);
        return;
      } else {
        if (!(await queue.flushExportSettingsSaves())) {
          setError(useQueueStore.getState().error);
          return;
        }
        await queue.add(
          metadata,
          queueItem?.exportSettings ?? useUiStore.getState().previewExportSettings,
          queueItem?.settings ?? settings
        );
      }
      setError(useQueueStore.getState().error);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(undefined);
    }
  }

  if (entry?.status === 'fetch_failed') return null;
  const remove = queued && queued.status !== 'active';
  const add = (
    <Button
      variant="secondary"
      className="min-w-0 flex-1 bg-foreground/5 px-1.5 text-muted-foreground"
      icon="playlistAdd"
      label={t(queued ? 'playlist.requeue' : 'playlist.add')}
      tooltip={queued && t('playlist.readd')}
      loading={pending === 'add'}
      disabled={!settings || !!pending}
      onClick={() => void act('add')}
    />
  );

  return (
    <>
      {error && (
        <p role="alert" className="line-clamp-2 shrink-0 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <MediaActions>
        {remove ? (
          <ButtonGroup className="w-full">
            {add}
            <Button
              variant="secondary"
              className="min-w-0 flex-1 bg-foreground/5 px-1.5 text-muted-foreground"
              icon="playlistRemove"
              label={t('playlist.unqueue')}
              tooltip={t('playlist.remove')}
              disabled={!!pending}
              loading={pending === 'remove'}
              onClick={() => void act('remove')}
            />
          </ButtonGroup>
        ) : (
          add
        )}
      </MediaActions>
    </>
  );
}
