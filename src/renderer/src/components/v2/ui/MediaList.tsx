import { cn } from '@renderer/lib/utils';
import type { MediaSelection } from '@renderer/v2/useMediaSelection';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DownloadHistoryEntry, QueueItem } from '../../../../../shared/types';
import { Button } from './Button';
import { Empty, EmptyMedia, EmptyTitle } from './Empty';
import { Icon } from './Icon';
import { MediaActions } from './MediaActions';
import { Progress } from './Progress';
import type { SortableRow } from './Sortable';
import { Thumbnail } from './Thumbnail';

type MediaListProps = {
  selection: MediaSelection;
  empty: boolean;
  loading?: boolean;
  error?: string;
  canClear?: boolean;
  onClear: () => Promise<void>;
  onDelete: (ids: string[]) => Promise<void>;
  controls?: ReactNode;
  children: ReactNode;
};

export function MediaList({
  selection,
  empty,
  loading,
  error,
  canClear = !empty,
  onClear,
  onDelete,
  controls,
  children
}: MediaListProps): React.JSX.Element {
  const { t } = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  const { tab, activeId, selectedIds, clear } = selection;
  const count = selectedIds.size;
  const hasActions = canClear || !!controls;

  useEffect(() => {
    if (activeId) {
      list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeId]);

  return (
    <section className="relative flex h-full min-h-0 flex-col">
      <div
        ref={list}
        role="list"
        aria-label={t(`${tab}.title`)}
        className="scroll-fade-y min-h-0 flex-1 divide-y overflow-x-hidden overflow-y-auto overscroll-contain inert:opacity-0 motion-safe:transition-opacity [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]"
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
        <p
          role="alert"
          className={cn(
            'line-clamp-2 shrink-0 px-3 pb-2 text-xs text-destructive inert:opacity-0 motion-safe:transition-opacity',
            hasActions && 'mb-16'
          )}
        >
          {error}
        </p>
      )}
      {hasActions && (
        <MediaActions>
          {canClear && (
            <Button
              type="button"
              variant={count ? 'destructive' : 'secondary'}
              className={count ? undefined : 'bg-foreground/5 text-muted-foreground'}
              icon="trash"
              label={count ? t('actions.deleteCount', { count }) : t('actions.clear')}
              onClick={() => void (count ? onDelete([...selectedIds]) : onClear())}
            />
          )}
          {controls}
        </MediaActions>
      )}
    </section>
  );
}

type MediaRowProps = {
  item: DownloadHistoryEntry | QueueItem;
  selection: MediaSelection;
  status: string;
  detail: string;
  sortable?: SortableRow;
  position?: number;
  progress?: number;
  children?: ReactNode;
  onRemove: () => Promise<void>;
};

export function MediaRow({
  item,
  selection,
  status,
  detail,
  sortable,
  position,
  progress,
  children,
  onRemove
}: MediaRowProps): React.JSX.Element {
  const { t } = useTranslation();
  const description = useId();
  const current = selection.activeId === item.id;
  const selected = selection.selectedIds.has(item.id);
  const activator = sortable?.activator;
  const sorting = sortable?.isSorting;
  const running = item.status === 'active';
  const failed = item.status === 'failed' || item.status === 'fetch_failed';
  const remove = t(running ? 'queue.actions.skip' : 'queue.actions.remove');

  return (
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
        title={item.error || item.metadata.title}
        aria-describedby={[description, activator?.['aria-describedby']].filter(Boolean).join(' ')}
        className={cn(
          'absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          activator ? 'cursor-grab touch-none active:cursor-grabbing' : 'cursor-pointer'
        )}
        onClick={(event) => selection.activate(event, item.id)}
      />
      <div className="pointer-events-none relative shrink-0">
        <Thumbnail src={item.metadata.thumbnail} duration={item.metadata.duration} size="sm" />
        {children && !sorting && (
          <div className="absolute inset-0 hidden items-center justify-center rounded-md bg-black/70 text-white empty:hidden! group-hover/row:flex group-has-[:focus-visible]/row:flex [&_button]:pointer-events-auto">
            {children}
          </div>
        )}
      </div>
      <div className="pointer-events-none flex min-w-0 flex-1 flex-col gap-0.5">
        <div
          id={description}
          className="flex items-center gap-1.5 pe-5 text-xs text-muted-foreground"
        >
          <span
            className={cn(
              'size-1.5 shrink-0 rounded-full bg-muted-foreground',
              running && 'animate-pulse bg-green',
              item.status === 'completed' && 'bg-green',
              failed && 'bg-destructive',
              item.status === 'pending' && 'bg-yellow'
            )}
          />
          <span className={cn('truncate', failed && 'text-destructive')}>{status}</span>
        </div>
        <span className="truncate font-medium">{item.metadata.title}</span>
        <span
          className={cn(
            'truncate text-xs text-muted-foreground',
            failed && item.error && 'text-destructive'
          )}
        >
          {item.error || detail}
        </span>
        {running && <Progress value={progress} shimmer className="h-1" aria-label={status} />}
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
        className="pointer-events-none absolute end-1 top-1 text-muted-foreground opacity-0 hover:bg-destructive/15 hover:text-destructive group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-[:focus-visible]/row:pointer-events-auto group-has-[:focus-visible]/row:opacity-100"
        tooltip={remove}
        aria-label={remove}
        onClick={() => void onRemove()}
      />
    </div>
  );
}
