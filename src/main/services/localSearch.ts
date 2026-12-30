import type { DownloadHistoryEntry, HistoryVisibility, QueueItem } from '../../shared/types';
import { isHistoryEntryVisible } from '../../shared/historyEntryCapabilities';
import { playlistKey } from '../../shared/playlist';
import type {
  LocalSearchItem,
  LocalSearchRequest,
  LocalSearchResults,
  SearchPage
} from '../../shared/search';

export function searchLibrary(
  request: LocalSearchRequest,
  queue: QueueItem[],
  history: DownloadHistoryEntry[],
  historyVisibility?: HistoryVisibility
): LocalSearchResults {
  const words = request.query.trim().toLowerCase().split(/\s+/);
  const queued = new Set<string>();
  const downloaded = new Set<string>();

  function match<T extends QueueItem | DownloadHistoryEntry>(
    source: LocalSearchItem['source'],
    records: T[],
    limit: number,
    visible?: (record: T) => boolean
  ): SearchPage<LocalSearchItem> {
    const items: LocalSearchItem[] = [];
    let hasMore = false;
    for (const record of records) {
      const { id, metadata, status } = record;
      const { title, uploader, thumbnail, duration, webpageUrl, url } = metadata;
      const badge =
        status === 'completed'
          ? downloaded
          : source === 'queue' && ['active', 'pending', 'paused'].includes(status)
            ? queued
            : null;
      if (badge && request.urls.length) {
        badge.add(playlistKey(url));
        if (webpageUrl) badge.add(playlistKey(webpageUrl));
      }
      // Visibility affects history rows, while online badges still reflect saved downloads.
      if (!limit || hasMore || (visible && !visible(record))) continue;
      const content = [title, uploader, url, webpageUrl].join(' ').toLowerCase();
      if (!words.every((word) => content.includes(word))) continue;
      if (items.length >= limit) {
        hasMore = true;
        continue;
      }
      items.push({
        source,
        id,
        status,
        title,
        uploader,
        duration,
        thumbnail,
        url: webpageUrl || url
      } as LocalSearchItem);
    }
    return { items, hasMore };
  }

  return {
    queue: match('queue', queue, request.queueLimit),
    history: match('history', history, request.historyLimit, (entry) =>
      isHistoryEntryVisible(entry.status, historyVisibility)
    ),
    queued: request.urls.filter((url) => queued.has(playlistKey(url))),
    downloaded: request.urls.filter((url) => downloaded.has(playlistKey(url)))
  };
}
