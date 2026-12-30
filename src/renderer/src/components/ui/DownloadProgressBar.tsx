import { useTranslation } from 'react-i18next';
import { formatPercent } from '@renderer/lib/formatters';
import { cn } from '@renderer/lib/utils';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import {
  summarizeTransfers,
  transferStage,
  type ActiveTransfer
} from '@renderer/lib/downloadProgress';
import { transferDetails } from '@renderer/lib/transferDetails';
import { useActiveTransfers } from '@renderer/hooks/useActiveTransfers';
import { HoverCard, HoverCardContent, HoverCardTrigger } from './HoverCard';
import { MediaCard } from './MediaCard';
import { Progress } from './Progress';

// Leave room for Cancel, the 34px compact icon column and the native title bar controls.
const cardInsets = { top: 8, bottom: 8, left: 8, right: 216 };
const compactCardInsets = { ...cardInsets, left: 96, right: cardInsets.right + 34 };

export function TransferCard({
  transfer,
  compact
}: {
  transfer: ActiveTransfer;
  compact: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const logPath = transfer.progress?.logPath;
  const direct = useHistoryStore((state) =>
    transfer.id === 'direct' && logPath
      ? state.entries.find(
          (entry) => entry.status === 'started' && !entry.queueItemId && entry.logPath === logPath
        )
      : undefined
  );
  const item = transfer.item ?? direct;
  const { stage, percentage, speed, eta } = summarizeTransfers([transfer]);
  const stageLabel = t(`download.${stage}`);
  const footer = (
    <div
      data-slot="transfer-progress"
      className={cn('space-y-2 p-3 text-xs tabular-nums', compact && 'space-y-1 py-1')}
    >
      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
        <span>
          {stageLabel} <span className="font-bold">{formatPercent(percentage)}</span>
        </span>
        <span className="truncate text-muted-foreground">
          {transferDetails(stage, speed, eta, t)}
        </span>
      </div>
      <Progress value={percentage} shimmer aria-label={stageLabel} />
    </div>
  );

  if (!item) return footer;
  return (
    <MediaCard item={item} progress={transfer.progress} compact={compact} progressFooter={footer} />
  );
}

export function DownloadProgressBar(): React.JSX.Element {
  const { t } = useTranslation();
  const compact = useSettingsStore((state) => state.settings?.compactMode === true);
  const transfers = useActiveTransfers();

  return (
    <div data-slot="download-progress" className="flex gap-1">
      {transfers.length === 0 && <Progress value={0} aria-label={t('download.idle')} />}
      {transfers.map((transfer) => {
        const { id, title, progress } = transfer;
        const label = title || t(`download.${transferStage(progress)}`);
        const bar = <Progress key={id} aria-label={label} value={progress?.percentage} shimmer />;
        if (transfers.length === 1) return bar;
        return (
          <HoverCard key={id} openDelay={300} closeDelay={180}>
            <HoverCardTrigger asChild>
              <div
                role="group"
                aria-label={label}
                tabIndex={0}
                className="-my-1 min-w-0 flex-1 cursor-help rounded-full py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {bar}
              </div>
            </HoverCardTrigger>
            <HoverCardContent
              side="top"
              sideOffset={4}
              collisionPadding={compact ? compactCardInsets : cardInsets}
              sticky="always"
              className={cn(
                '[-webkit-app-region:no-drag] max-h-(--radix-hover-card-content-available-height) overflow-x-hidden overflow-y-auto p-0',
                compact ? 'w-md' : 'w-80'
              )}
            >
              <TransferCard transfer={transfer} compact={compact} />
            </HoverCardContent>
          </HoverCard>
        );
      })}
    </div>
  );
}
