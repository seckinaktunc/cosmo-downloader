import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getHistoryQueueAction } from '@renderer/lib/historyEntryActions';
import { getSourceUrl } from '@renderer/lib/utils';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUiStore } from '@renderer/stores/uiStore';
import type { DownloadHistoryEntry, VideoMetadata } from '../../../../../shared/types';
import { Button } from '../ui/Button';
import { MediaActions } from '../ui/MediaActions';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';

type OverviewQueueActionProps = {
  metadata: VideoMetadata;
  entry?: DownloadHistoryEntry;
};

export function OverviewQueueAction({
  metadata,
  entry
}: OverviewQueueActionProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const duplicate = useQueueStore(
    (state) =>
      !entry && state.items.some((item) => getSourceUrl(item.metadata) === getSourceUrl(metadata))
  );
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string>();
  const action = entry ? getHistoryQueueAction(entry.status) : 'download';

  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(false), 1600);
    return () => window.clearTimeout(timer);
  }, [added]);

  async function enqueue(): Promise<void> {
    if (!settings || pending) return;
    setConfirm(false);
    setPending(true);
    setAdded(false);
    setError(undefined);
    try {
      if (entry) {
        const history = useHistoryStore.getState();
        await history.flushExportSettingsSaves();
        if (await history.requeue(entry.id)) setAdded(true);
        else setError(useHistoryStore.getState().error);
      } else {
        const { previewExportSettings } = useUiStore.getState();
        const item = await useQueueStore.getState().add(metadata, previewExportSettings, settings);
        if (item) setAdded(true);
        else setError(useQueueStore.getState().error);
      }
    } finally {
      setPending(false);
    }
  }

  if (!action) return null;
  const label = action === 'requeue' ? t('history.actions.requeue') : t('queue.add');
  const button = (
    <Button
      type="button"
      variant="secondary"
      className="bg-foreground/5 text-muted-foreground"
      icon={added ? 'check' : 'add'}
      label={added ? t('mediaSearch.queued') : label}
      loading={pending}
      disabled={!settings}
      onClick={duplicate ? undefined : () => void enqueue()}
    />
  );

  return (
    <>
      {error && (
        <p
          role="alert"
          className="mt-auto mb-16 line-clamp-2 shrink-0 px-3 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      <MediaActions>
        {duplicate ? (
          <Popover open={confirm} onOpenChange={setConfirm}>
            <PopoverTrigger asChild>{button}</PopoverTrigger>
            <PopoverContent
              side="top"
              align="center"
              aria-label={t('queue.duplicateTitle')}
              className="w-72 space-y-3 p-3 text-sm"
            >
              <p className="font-semibold">{t('queue.duplicateTitle')}</p>
              <p className="text-muted-foreground">{t('queue.duplicateMessage')}</p>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  label={t('actions.cancel')}
                  onClick={() => setConfirm(false)}
                />
                <Button
                  type="button"
                  size="sm"
                  label={t('queue.addDuplicate')}
                  onClick={() => void enqueue()}
                />
              </div>
            </PopoverContent>
          </Popover>
        ) : (
          button
        )}
      </MediaActions>
    </>
  );
}
