import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@renderer/lib/utils';
import { useSearchStore } from '@renderer/stores/searchStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import {
  MAX_QUERY_LENGTH,
  SEARCH_PROVIDERS,
  getSearchProvider,
  type LocalSearchItem,
  type SearchItem
} from '@shared/search';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Logo } from '../ui/Logo';
import { Skeleton } from '../ui/Skeleton';
import { Thumbnail } from '../ui/Thumbnail';

type ResultsProps = {
  id: string;
  active?: string;
  highlight: (id?: string) => void;
  select: (item: SearchItem | LocalSearchItem) => void;
};

function LoadingResults(): React.JSX.Element {
  return (
    <div aria-hidden="true">
      {[0, 1, 2].map((key) => (
        <div key={key} className="flex items-center gap-3 p-2">
          <Skeleton className="aspect-video h-12" />
          <div className="flex-1 space-y-2">
            <Skeleton className={key === 1 ? 'w-2/3 h-3.5' : 'w-1/2 h-3.5'} />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SearchResults({ id, active, highlight, select }: ResultsProps): React.JSX.Element {
  const { t } = useTranslation();
  const search = useSearchStore();
  const showRecent = useSettingsStore((state) => state.settings?.rememberRecentSearches !== false);
  const { settings, query, online, local, loading, error } = search;
  const updatingLocal = search.localQuery !== query;
  const platform = getSearchProvider(settings);
  const provider = SEARCH_PROVIDERS[platform];
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query]);
  // Submitting a recent query or loading the final page can remove the active option.
  useLayoutEffect(() => {
    if (active && !list.current?.contains(document.getElementById(active))) highlight(undefined);
  });

  const titleClass = 'flex h-8 items-center gap-2 px-2 text-xs font-medium text-muted-foreground';
  const rowClass =
    'flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-md p-2 text-start hover:bg-foreground/5 aria-selected:bg-foreground/10';
  const moreClass = 'w-full text-muted-foreground aria-selected:bg-foreground/10';

  function option(key: string): React.ComponentProps<'button'> {
    const optionId = `${id}-${key}`;
    return {
      id: optionId,
      type: 'button',
      role: 'option',
      tabIndex: -1,
      'aria-selected': active === optionId,
      onMouseMove: () => highlight(optionId)
    };
  }

  function result(item: SearchItem | LocalSearchItem): React.JSX.Element {
    const saved = 'source' in item;
    const key = `${saved ? item.source : 'online'}-${item.id}`;
    return (
      <button
        {...option(key)}
        key={key}
        className={rowClass}
        disabled={saved && updatingLocal}
        onClick={() => select(item)}
      >
        <Thumbnail src={item.thumbnail} duration={item.duration} size="xs" />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block truncate font-medium">{item.title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {item.uploader || (saved ? item.url : provider)}
          </span>
        </span>
        {saved ? (
          <Badge variant="outline" label={t(`${item.source}.status.${item.status}`)} />
        ) : (
          <>
            {local?.queued.includes(item.url) && (
              <Badge variant="outline" icon="list" label={t('mediaSearch.queued')} />
            )}
            {local?.downloaded.includes(item.url) && (
              <Badge variant="success" icon="check" label={t('mediaSearch.downloaded')} />
            )}
          </>
        )}
      </button>
    );
  }

  return (
    <div
      ref={list}
      id={id}
      role="listbox"
      aria-label={t('mediaSearch.results')}
      className="[-webkit-app-region:no-drag] absolute inset-x-0 top-full z-50 mt-2 max-h-[min(36rem,calc(100vh-4.5rem))] divide-y overflow-y-auto overscroll-contain rounded-lg border bg-popover/95 text-sm text-popover-foreground shadow-xl backdrop-blur-xl [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] animate-in fade-in-0 slide-in-from-top-1 duration-150"
      onMouseDown={(event) => event.preventDefault()}
    >
      {search.saveFailed && (
        <p role="alert" className="p-3 text-muted-foreground">
          {t('mediaSearch.saveFailed')}
        </p>
      )}
      {showRecent && !query && !search.draft?.trim() && settings.recent.length > 0 && (
        <div role="group" aria-label={t('mediaSearch.recent')} className="p-1.5">
          <div className={cn(titleClass, 'justify-between pe-0')}>
            {t('mediaSearch.recent')}
            <Button size="sm" variant="ghost" onClick={() => search.removeRecent()}>
              {t('mediaSearch.clearAll')}
            </Button>
          </div>
          {settings.recent.map((item, index) => (
            <div key={`${item.provider}-${item.query}`} className="flex items-center gap-1">
              <button
                {...option(`recent-${index}`)}
                className={rowClass}
                onClick={() => search.submit(item)}
              >
                <Logo name={item.provider} className="size-4" />
                <span className="truncate">{item.query}</span>
              </button>
              <Button
                icon="close"
                size="icon-sm"
                variant="ghost"
                className="me-1 text-muted-foreground"
                aria-label={t('mediaSearch.remove', { query: item.query })}
                onClick={() => search.removeRecent(item)}
              />
            </div>
          ))}
        </div>
      )}
      {!query && search.draft?.trim() && (
        <p role="status" className="p-3 text-muted-foreground">
          {search.draft.trim().length > MAX_QUERY_LENGTH
            ? t('mediaSearch.tooLong', { count: MAX_QUERY_LENGTH })
            : t('mediaSearch.pressEnter', { provider })}
        </p>
      )}
      {query && (
        <div role="group" aria-label={provider} aria-busy={loading} className="p-1.5">
          <div className={titleClass}>
            <Logo name={platform} className="size-4" />
            {provider}
          </div>
          {online.map(result)}
          {loading && online.length === 0 && <LoadingResults />}
          <div role="status" className="text-center text-sm text-muted-foreground">
            {loading && <span className="sr-only">{t('mediaSearch.loading')}</span>}
            {error && <p className="p-2">{t('mediaSearch.failed', { provider })}</p>}
            {!loading && !error && !online.length && (
              <p className="p-3">{t('mediaSearch.empty', { provider })}</p>
            )}
          </div>
          {(error || search.moreOnline) && (
            <Button
              {...option('more-online')}
              size="sm"
              variant="ghost"
              disabled={loading}
              className={moreClass}
              onClick={() => search.more('online')}
            >
              {loading && <Icon name="spinner" />}
              {t(error ? 'mediaSearch.retry' : 'mediaSearch.more')}
            </Button>
          )}
        </div>
      )}
      {(['queue', 'history'] as const).map((source) => {
        const page = local?.[source];
        if (
          !page?.items.length ||
          !(source === 'queue' ? settings.includeQueue : settings.includeHistory)
        )
          return null;
        const title = t(`${source}.title`);
        return (
          <div
            key={source}
            role="group"
            aria-label={title}
            aria-busy={updatingLocal}
            className="p-1.5"
          >
            <div className={titleClass}>
              <Icon name={source === 'queue' ? 'list' : 'history'} className="size-4" />
              {title}
            </div>
            {page.items.map(result)}
            {page.hasMore && (
              <Button
                {...option(`more-${source}`)}
                size="sm"
                variant="ghost"
                disabled={updatingLocal}
                className={cn(moreClass, 'disabled:opacity-100')}
                onClick={() => search.more(source)}
              >
                {t('mediaSearch.more')}
              </Button>
            )}
          </div>
        );
      })}
      {search.localError && (
        <div className="flex items-center justify-center gap-2 p-2 text-muted-foreground">
          {t('mediaSearch.localFailed')}
          <Button
            {...option('retry-local')}
            size="sm"
            variant="ghost"
            onClick={() => void search.refreshLocal()}
          >
            {t('mediaSearch.retry')}
          </Button>
        </div>
      )}
    </div>
  );
}
