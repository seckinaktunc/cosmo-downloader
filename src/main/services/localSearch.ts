import type { DownloadHistoryEntry, QueueItem } from '../../shared/types';
import type {
  LocalSearchItem,
  LocalSearchRequest,
  LocalSearchResults,
  SearchPage
} from '../../shared/search';

function mediaKey(input: string): string {
  if (!URL.canParse(input)) return input;
  const url = new URL(input);
  const host = url.hostname.replace(/^(www|m)\./, '');
  const [, section, videoId] = url.pathname.split('/');
  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtu.be') {
    const id =
      host === 'youtu.be'
        ? section
        : ['shorts', 'live', 'embed'].includes(section)
          ? videoId
          : url.searchParams.get('v');
    if (id) return `youtube:${id}`;
  }
  if (host === 'soundcloud.com') return host + url.pathname.replace(/\/$/, '');
  return url.href;
}

export function searchLibrary(
  request: LocalSearchRequest,
  queue: QueueItem[],
  history: DownloadHistoryEntry[]
): LocalSearchResults {
  const words = request.query.trim().toLowerCase().split(/\s+/);
  const queued = new Set<string>();
  const downloaded = new Set<string>();

  function match(
    source: LocalSearchItem['source'],
    records: (QueueItem | DownloadHistoryEntry)[],
    limit: number
  ): SearchPage<LocalSearchItem> {
    const items: LocalSearchItem[] = [];
    let hasMore = false;
    for (const { id, metadata, status } of records) {
      const { title, uploader, thumbnail, duration, webpageUrl, url } = metadata;
      const badge =
        status === 'completed'
          ? downloaded
          : source === 'queue' && ['active', 'pending', 'paused'].includes(status)
            ? queued
            : null;
      if (badge && request.urls.length) {
        badge.add(mediaKey(url));
        if (webpageUrl) badge.add(mediaKey(webpageUrl));
      }
      if (!limit || hasMore) continue;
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
    history: match('history', history, request.historyLimit),
    queued: request.urls.filter((url) => queued.has(mediaKey(url))),
    downloaded: request.urls.filter((url) => downloaded.has(mediaKey(url)))
  };
}
