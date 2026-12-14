import {
  SEARCH_PAGE_SIZE,
  type SearchItem,
  type SearchPage,
  type SearchProvider,
  type SearchRequest
} from '../../shared/search';

export function searchArgs({ provider, query, offset }: SearchRequest): string[] {
  // Fetch one extra row to know when to hide "Show more".
  const end = offset + SEARCH_PAGE_SIZE + 1;
  const term = query.trim();
  const target = {
    youtube: `ytsearch${end}:${term}`,
    youtubeMusic: `https://music.youtube.com/search?q=${encodeURIComponent(term)}#songs`,
    soundcloud: `scsearch${end}:${term}`
  };
  return [
    '--ignore-config',
    '--flat-playlist',
    '--skip-download',
    '--dump-single-json',
    '--encoding',
    'utf-8',
    '--playlist-start',
    String(offset + 1),
    '--playlist-end',
    String(end),
    '--',
    target[provider]
  ];
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function webUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'https:' || url.protocol === 'http:') return url;
  return undefined;
}

function thumbnail(entry: Record<string, unknown>): string | undefined {
  const image = webUrl(entry.thumbnail);
  if (image) return image.href;
  if (!Array.isArray(entry.thumbnails)) return;
  const candidates = entry.thumbnails.filter((item) => webUrl(item?.url));
  return (candidates.find((item) => item.width >= 240) ?? candidates.at(-1))?.url;
}

function parseItem(provider: SearchProvider, entry: Record<string, unknown>): SearchItem | null {
  const id = text(entry.id);
  const title = text(entry.title);
  if (!id || !title) return null;

  let url: string;
  if (provider === 'soundcloud') {
    // The flat "url" is often an API endpoint. Use the public permalink.
    const link = [entry.webpage_url, entry.url]
      .map(webUrl)
      .find(
        (candidate) =>
          candidate &&
          ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'].includes(candidate.hostname)
      );
    if (!link) return null;
    url = link.href;
  } else {
    if (!/^[\w-]{11}$/.test(id)) return null;
    const host = provider === 'youtubeMusic' ? 'music' : 'www';
    url = `https://${host}.youtube.com/watch?v=${id}`;
  }

  return {
    id,
    title,
    url,
    uploader: text(entry.uploader) ?? text(entry.channel) ?? text(entry.artist),
    duration: typeof entry.duration === 'number' && entry.duration > 0 ? entry.duration : undefined,
    thumbnail:
      thumbnail(entry) ??
      (provider === 'soundcloud' ? undefined : `https://i.ytimg.com/vi/${id}/mqdefault.jpg`)
  };
}

export function parseSearchPage(provider: SearchProvider, output: string): SearchPage {
  const data = JSON.parse(output);
  if (!Array.isArray(data?.entries)) throw new Error('Invalid search response');
  const items: SearchItem[] = [];
  for (const entry of data.entries.slice(0, SEARCH_PAGE_SIZE)) {
    if (!entry || typeof entry !== 'object') continue;
    const item = parseItem(provider, entry);
    if (item && !items.some((other) => other.id === item.id)) items.push(item);
  }
  return { items, hasMore: data.entries.length > SEARCH_PAGE_SIZE };
}
