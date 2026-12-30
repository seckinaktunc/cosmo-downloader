import { Button } from '@renderer/components/ui/Button';
import { Logo } from '@renderer/components/ui/Logo';
import { Icon } from './Icon';
import { AlertDialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { formatPercent } from '@renderer/lib/formatters';
import { summarizeTransfers, type ActiveTransfer } from '@renderer/lib/downloadProgress';
import { transferDetails } from '@renderer/lib/transferDetails';
import { useActiveTransfers } from '@renderer/hooks/useActiveTransfers';
import { cn } from '@renderer/lib/utils';
import { useActiveExportSettings } from '@renderer/hooks/useActiveExportSettings';
import { retryHistoryLink } from '@renderer/hooks/useMediaLink';
import { getHistoryQueueAction } from '@shared/historyEntryCapabilities';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useMediaOverview } from '@renderer/lib/mediaTabs';
import { usePlaylistQueue } from '@renderer/lib/playlistQueue';
import { startSelectedDownload } from '@renderer/lib/startDownload';
import { useState } from 'react';

type DownloadButtonProps = { compact?: boolean };

function ActiveDownloadButton({
  compact,
  transfers
}: DownloadButtonProps & {
  transfers: ActiveTransfer[];
}): React.JSX.Element {
  const { t } = useTranslation();
  const run = useQueueStore((state) => state.run);
  const pending = useQueueStore((state) =>
    state.items.some((item) => item.status === 'pending' || item.status === 'paused')
  );
  const { stage, percentage, speed, eta } = summarizeTransfers(transfers);
  const stageLabel = t(`download.${stage}`);
  const percentageLabel = formatPercent(percentage);
  const cancelLabel = t('bottom.cancel', { count: transfers.length });
  const position = run && run.total > 1 ? `${run.position}/${run.total}` : undefined;
  const details = transferDetails(stage, speed, eta, t);
  const cancel = (): void => {
    void useQueueStore.getState().cancelActive(transfers.map((item) => item.id));
  };

  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>
        <Button
          size="lg"
          className="h-16 w-48 px-2 font-normal"
          aria-label={cancelLabel}
          aria-description={[position, stageLabel, percentageLabel, details]
            .filter(Boolean)
            .join(' ')}
        >
          <span className="flex min-w-0 flex-col items-center gap-0.5 tabular-nums group-hover/button:hidden group-focus-visible/button:hidden">
            <span className="flex max-w-full items-center gap-1.5 text-sm leading-tight">
              {position && <span>{position}</span>}
              <span className="truncate">{stageLabel}</span>
              {stage !== 'preparing' && !percentageLabel ? (
                <Icon
                  name="spinner"
                  aria-hidden="true"
                  className="size-3.5 motion-reduce:animate-none"
                />
              ) : (
                <span className="font-bold">{percentageLabel}</span>
              )}
            </span>
            <span className="min-h-4 max-w-full truncate text-xs text-background/75">
              {details}
            </span>
          </span>
          <span className="hidden items-center gap-1.5 text-sm group-hover/button:flex group-focus-visible/button:flex">
            <Icon name="close" aria-hidden="true" />
            {cancelLabel}
          </span>
        </Button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <AlertDialog.Content
          className={cn(
            'fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-popover text-sm text-popover-foreground shadow-xl [-webkit-app-region:no-drag]',
            compact ? 'flex w-[30rem] items-center gap-3 p-2 ps-3' : 'w-[26rem] space-y-3 p-4'
          )}
        >
          <div className={cn('min-w-0 flex-1', !compact && 'space-y-2')}>
            <AlertDialog.Title className="font-semibold">
              {t('bottom.confirmCancel', { count: transfers.length })}
            </AlertDialog.Title>
            <AlertDialog.Description
              className={cn('text-muted-foreground', compact && 'text-xs', !pending && 'sr-only')}
            >
              {pending ? t('bottom.pendingKept') : cancelLabel}
            </AlertDialog.Description>
          </div>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button
                variant="ghost"
                size={compact ? 'sm' : 'default'}
                label={t('bottom.keepDownloading')}
              />
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button
                variant="destructive"
                size={compact ? 'sm' : 'default'}
                label={t('bottom.yesCancel')}
                onClick={cancel}
              />
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export default function DownloadButton({
  compact = false
}: DownloadButtonProps): React.JSX.Element {
  const { t } = useTranslation();
  const { metadata, exportSettings, target } = useActiveExportSettings();
  const settings = useSettingsStore((state) => state.settings);
  const transfers = useActiveTransfers();
  const ready = useQueueStore((state) =>
    state.items.some((item) => item.status === 'pending' || item.status === 'paused')
  );
  const track = useMediaOverview((state) => state.track);
  const busy = usePlaylistQueue((state) => state.busy);
  const [starting, setStarting] = useState(false);

  async function start(): Promise<void> {
    if (!settings || transfers.length || starting || busy) return;
    if (target?.type === 'history') {
      const entry = useHistoryStore.getState().entries.find((item) => item.id === target.entryId);
      if (!entry) return;
      if (getHistoryQueueAction(entry.status) === null) {
        // A failed fetch holds the original URL, not downloadable metadata.
        // Retry the preview without starting other pending queue items.
        setStarting(true);
        try {
          await retryHistoryLink(entry.metadata.url, settings);
        } finally {
          setStarting(false);
        }
        return;
      }
    }
    if (metadata?.playlist) {
      const index = track?.parentId === metadata.requestId ? track.index : undefined;
      usePlaylistQueue.getState().request(metadata, exportSettings, true, index);
      return;
    }
    setStarting(true);
    try {
      await startSelectedDownload({ metadata, exportSettings, target }, settings);
    } finally {
      setStarting(false);
    }
  }

  if (transfers.length) {
    // A new group of transfers needs its own confirmation.
    return (
      <ActiveDownloadButton
        key={transfers.map((item) => item.id).join(',')}
        compact={compact}
        transfers={transfers}
      />
    );
  }

  return (
    <Button
      size="lg"
      className="h-16 w-48"
      onClick={() => void start()}
      disabled={!settings || starting || busy || (!metadata && !ready)}
    >
      <div className="flex items-center gap-3">
        <Logo aria-hidden="true" />
        <span>{t('bottom.download')}</span>
      </div>
    </Button>
  );
}
