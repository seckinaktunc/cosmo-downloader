import { cn } from '@renderer/lib/utils';
import { useQueueStore } from '@renderer/stores/queueStore';
import type { MediaSelection } from '@renderer/hooks/useMediaSelection';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { DownloadHistoryEntry, DownloadProgress, QueueItem } from '@shared/types';
import { Button } from './Button';
import { ConfirmClearButton } from './ConfirmClearButton';
import { Empty, EmptyMedia, EmptyTitle } from './Empty';
import { HoverCard, HoverCardContent, HoverCardTrigger } from './HoverCard';
import { Icon, type IconName } from './Icon';
import { MediaActions, mediaScrollArea } from './MediaActions';
import { MediaCard, MediaDate } from './MediaCard';
import { Progress } from './Progress';
import type { SortableRow } from './Sortable';
import { Thumbnail } from './Thumbnail';
import { Tooltip, TooltipContent, TooltipTrigger } from './Tooltip';

type MediaListProps = {
  listRef?: RefObject<HTMLDivElement | null>;
  selection: MediaSelection;
  empty: boolean;
  loading?: boolean;
  error?: string;
  canClear?: boolean;
  onClear: () => Promise<void>;
  onDelete: (ids: string[]) => Promise<void>;
  children: ReactNode;
};

export function MediaList({
  listRef,
  selection,
  empty,
  loading,
  error,
  canClear = !empty,
  onClear,
  onDelete,
  children
}: MediaListProps): React.JSX.Element {
  const { t } = useTranslation();
  const internalList = useRef<HTMLDivElement>(null);
  const list = listRef ?? internalList;
  const { tab, activeId, selectedIds, clear } = selection;
  const count = selectedIds.size;
  const confirmHistory = tab === 'history' && count === 0;
  const clearButton = (
    <Button
      type="button"
      variant={count ? 'destructive' : 'secondary'}
      className={count ? undefined : 'bg-foreground/5 text-muted-foreground'}
      icon="trash"
      label={count ? t('actions.deleteCount', { count }) : t('actions.clear')}
      onClick={
        confirmHistory ? undefined : () => void (count ? onDelete([...selectedIds]) : onClear())
      }
    />
  );

  useEffect(() => {
    if (activeId) {
      list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeId, list]);

  return (
    <section className="flex h-full min-h-0 flex-col inert:opacity-0 motion-safe:transition-opacity">
      <div
        ref={list}
        role="list"
        aria-label={t(`${tab}.title`)}
        className={cn(mediaScrollArea, '[&>[role=listitem]]:border-b')}
        onClick={(event) => {
          if (event.target === event.currentTarget) clear();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.currentTarget.querySelector('[data-dragging]'))
            clear();
        }}
      >
        {empty ? (
          <Empty className="h-full gap-2 text-muted-foreground">
            <EmptyMedia variant="icon">
              <Icon name={loading ? 'spinner' : tab === 'history' ? 'history' : 'list'} />
            </EmptyMedia>
            {!loading && <EmptyTitle>{t(`${tab}.empty`)}</EmptyTitle>}
          </Empty>
        ) : (
          children
        )}
      </div>
      {error && (
        <p role="alert" className="line-clamp-2 shrink-0 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      {canClear && (
        <MediaActions>
          {confirmHistory ? (
            <ConfirmClearButton
              label={t('preferences.clearHistory')}
              description={t('preferences.clearHistoryDescription')}
              trigger={clearButton}
              onConfirm={onClear}
            />
          ) : (
            clearButton
          )}
        </MediaActions>
      )}
    </section>
  );
}

type MediaRowProps = {
  item: DownloadHistoryEntry | QueueItem;
  selection: MediaSelection;
  status: string;
  running: boolean;
  sortable?: SortableRow;
  position?: number;
  progress?: DownloadProgress;
  children?: ReactNode;
  onRemove: () => Promise<void>;
};

const statusIcons = {
  fetched: { icon: 'cloudCheck', color: 'text-blue' },
  fetch_failed: { icon: 'cloudX', color: 'text-red-400 dark:text-destructive' },
  pending: { icon: 'clock', color: 'text-yellow' },
  paused: { icon: 'pause', color: 'text-yellow' },
  active: { icon: 'download', color: 'text-green' },
  started: { icon: 'download', color: 'text-blue' },
  completed: { icon: 'check', color: 'text-green' },
  failed: { icon: 'warning', color: 'text-red-400 dark:text-destructive' },
  cancelled: { icon: 'none', color: 'text-white' }
} satisfies Record<MediaRowProps['item']['status'], { icon: IconName; color: string }>;

function HistoryProgress({
  entry,
  status
}: {
  entry: DownloadHistoryEntry;
  status: string;
}): React.JSX.Element {
  const id = entry.queueItemId;
  const queued = useQueueStore((state) =>
    id
      ? (state.progressById[id] ?? state.items.find((item) => item.id === id)?.progress)
      : undefined
  );
  return <Progress value={queued?.percentage} shimmer className="h-1" aria-label={status} />;
}

export function MediaRow({
  item,
  selection,
  status,
  running,
  sortable,
  position,
  progress,
  children,
  onRemove
}: MediaRowProps): React.JSX.Element {
  const { t } = useTranslation();
  const description = useId();
  const [open, setOpen] = useState(false);
  const current = selection.activeId === item.id;
  const selected = selection.selectedIds.has(item.id);
  const activator = sortable?.activator;
  const sorting = sortable?.isSorting;
  const remove = t(item.status === 'active' ? 'queue.actions.skip' : 'queue.actions.remove');
  const uploader = item.metadata.uploader || t('metadata.unknownUploader');
  const indicator = statusIcons[running ? 'active' : item.status];

  return (
    <HoverCard
      openDelay={500}
      closeDelay={200}
      open={open && !sorting}
      onOpenChange={(next) => setOpen(next && !sorting)}
    >
      <HoverCardTrigger
        asChild
        onPointerEnter={(event) => {
          if (event.buttons || sorting) event.preventDefault();
        }}
        onPointerDown={() => setOpen(false)}
        onFocus={(event) => {
          if (!event.target.matches(':focus-visible')) event.preventDefault();
        }}
      >
        <div
          className={cn(
            'group/row relative flex h-[76px] min-w-0 items-center gap-2 p-2 transition-colors',
            current || selected ? 'bg-foreground/10' : 'hover:bg-foreground/5',
            selected && 'ring-1 ring-inset ring-primary/60'
          )}
        >
          <button
            {...activator}
            type="button"
            aria-current={current}
            aria-pressed={selected || current}
            aria-label={item.metadata.title}
            aria-describedby={[description, activator?.['aria-describedby']]
              .filter(Boolean)
              .join(' ')}
            className={cn(
              'absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              activator ? 'cursor-grab touch-none active:cursor-grabbing' : 'cursor-pointer'
            )}
            onClick={(event) => selection.activate(event, item.id)}
          >
            {/* Keep the badge in the row button so dragging and selection work over it too. */}
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  data-slot="media-status"
                  role="img"
                  aria-label={status}
                  className={cn(
                    'absolute start-3 top-2.5 z-10 grid size-4 place-items-center rounded-sm bg-black/90 ring-1 ring-white/25',
                    indicator.color,
                    sorting && 'pointer-events-none'
                  )}
                >
                  <Icon
                    name={indicator.icon}
                    aria-hidden="true"
                    strokeWidth={2.5}
                    className={cn('size-3.5', running && 'motion-safe:animate-pulse')}
                  />
                </span>
              </TooltipTrigger>
              <TooltipContent>{status}</TooltipContent>
            </Tooltip>
          </button>
          <div className="pointer-events-none relative shrink-0">
            <Thumbnail src={item.metadata.thumbnail} duration={item.metadata.duration} size="sm" />
            {children && !sorting && (
              <div className="absolute inset-0 flex items-center justify-center rounded-md bg-black/70 text-white opacity-0 empty:hidden! group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100 [&_button]:pointer-events-auto [&_button:hover]:text-white">
                {children}
              </div>
            )}
          </div>
          <div className="pointer-events-none flex min-w-0 flex-1 flex-col gap-0.5 pe-5">
            <span id={description} className="sr-only">
              {status} {uploader} {item.error}
            </span>
            <span className="truncate font-medium">{item.metadata.title}</span>
            {running ? (
              <div className="flex h-4 items-center">
                {item.status === 'started' ? (
                  <HistoryProgress entry={item} status={status} />
                ) : (
                  <Progress
                    value={progress?.percentage}
                    shimmer
                    className="h-1"
                    aria-label={status}
                  />
                )}
              </div>
            ) : (
              <span className="truncate text-xs text-muted-foreground">
                {selection.tab === 'history' ? <MediaDate item={item} /> : uploader}
              </span>
            )}
          </div>
          {position && (
            <span className="pointer-events-none absolute end-2 top-2 text-xs tabular-nums text-muted-foreground group-hover/row:hidden group-has-[:focus-visible]/row:hidden">
              #{position}
            </span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            icon="close"
            className="pointer-events-none absolute end-1 top-1 text-muted-foreground opacity-0 hover:bg-destructive/15 hover:text-destructive group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100"
            tooltip={remove}
            aria-label={remove}
            onClick={async (event) => {
              const button = event.currentTarget;
              const row = event.detail === 0 ? button.closest('[role="listitem"]') : null;
              // The following sibling can be the paging sentinel. If the list
              // empties, keep the keyboard on the tab that owns this panel.
              const next =
                row?.nextElementSibling?.querySelector('button') ??
                row?.previousElementSibling?.querySelector('button');
              const tab = row?.closest('[role="tabpanel"]')?.getAttribute('aria-labelledby');
              await onRemove();
              if (row && !button.isConnected && document.activeElement === document.body) {
                if (next?.isConnected) next.focus();
                else if (tab) document.getElementById(tab)?.focus();
              }
            }}
          />
        </div>
      </HoverCardTrigger>
      <HoverCardContent
        side="right"
        sideOffset={8}
        collisionPadding={8}
        className="[-webkit-app-region:no-drag] max-h-(--radix-hover-card-content-available-height) w-80 overflow-x-hidden overflow-y-auto p-0"
      >
        <MediaCard item={item} progress={running ? progress : undefined}>
          {children}
        </MediaCard>
      </HoverCardContent>
    </HoverCard>
  );
}
