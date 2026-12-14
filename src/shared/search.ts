import type { DownloadHistoryStatus, QueueItemStatus } from './types';

export const SEARCH_PROVIDERS = {
  youtube: 'YouTube',
  youtubeMusic: 'YouTube Music',
  soundcloud: 'SoundCloud'
} as const;

export type SearchProvider = keyof typeof SEARCH_PROVIDERS;
export type SearchQuery = { provider: SearchProvider; query: string };
export type SearchSettings = {
  // Keep the globe until a platform has been explicitly chosen.
  provider: SearchProvider | null;
  includeQueue: boolean;
  includeHistory: boolean;
  recent: SearchQuery[];
};

export const DEFAULT_SEARCH_SETTINGS: SearchSettings = {
  provider: null,
  includeQueue: true,
  includeHistory: true,
  recent: []
};

export function getSearchProvider(settings: SearchSettings): SearchProvider {
  return settings.provider ?? 'youtube';
}

export const SEARCH_PAGE_SIZE = 5;
export const LOCAL_PAGE_SIZE = 3;
export const MAX_QUERY_LENGTH = 512;
export const MAX_RECENT_SEARCHES = 10;

export type SearchRequest = SearchQuery & { requestId: string; offset: number };
export type SearchItem = {
  id: string;
  title: string;
  url: string;
  uploader?: string;
  duration?: number;
  thumbnail?: string;
};
export type SearchPage<T = SearchItem> = { items: T[]; hasMore: boolean };
export type LocalSearchItem = SearchItem &
  (
    | { source: 'queue'; status: QueueItemStatus }
    | { source: 'history'; status: DownloadHistoryStatus }
  );
export type LocalSearchRequest = {
  query: string;
  queueLimit: number;
  historyLimit: number;
  urls: string[];
};
export type LocalSearchResults = {
  queue: SearchPage<LocalSearchItem>;
  history: SearchPage<LocalSearchItem>;
  queued: string[];
  downloaded: string[];
};

export function isSearchProvider(value: unknown): value is SearchProvider {
  return typeof value === 'string' && Object.hasOwn(SEARCH_PROVIDERS, value);
}

export function isSearchQuery(value: unknown): value is SearchQuery {
  return (
    !!value &&
    typeof value === 'object' &&
    'provider' in value &&
    isSearchProvider(value.provider) &&
    'query' in value &&
    typeof value.query === 'string' &&
    !!value.query.trim() &&
    value.query.length <= MAX_QUERY_LENGTH &&
    !value.query.includes('\0')
  );
}

export function sameSearch(a: SearchQuery, b: SearchQuery): boolean {
  return a.provider === b.provider && a.query.trim().toLowerCase() === b.query.trim().toLowerCase();
}
