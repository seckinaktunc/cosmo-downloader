import type { PlaylistEntry, QueueItem, VideoMetadata } from './types';
import { isSingleVideoUrl } from './url';

/** Identity shared by the playlist, queue actions and local search badges. */
export function playlistKey(input: string): string {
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
    if (id) return 'youtube:' + id;
  }
  if (host === 'soundcloud.com') return host + url.pathname.replace(/\/$/, '');
  return url.href;
}

// Retained completed rows are useful for reference, but must not block a new download.
export function isQueueDuplicateCandidate(item: QueueItem): boolean {
  return item.status !== 'completed' && item.status !== 'cancelled';
}

type PlaylistSelection = { index: number; entry: PlaylistEntry; duplicate: boolean };

// Use the same title, index and filename template fields for the queued
// download and for checking whether that exact export is already waiting.
export function playlistEntryMetadata(
  playlist: VideoMetadata,
  entry: PlaylistEntry,
  index: number,
  requestId: string
): VideoMetadata {
  return {
    requestId,
    playlistEntry: true,
    playlistTitle: playlist.title,
    playlistIndex: index + 1,
    url: entry.url,
    platform: playlist.platform,
    title: entry.title,
    thumbnail: entry.thumbnail,
    duration: entry.duration,
    uploader: entry.uploader,
    containers: [],
    videoCodecs: [],
    audioCodecs: [],
    fpsOptions: [],
    formats: []
  };
}

/** Count the same entries in the confirmation prompt and in the queue insertion. */
export function summarizePlaylist(
  entries: PlaylistEntry[],
  queue: QueueItem[],
  indices: number[]
): {
  available: number;
  unavailable: number;
  duplicates: number;
  items: PlaylistSelection[];
} {
  const seen = new Set(
    queue
      .filter(isQueueDuplicateCandidate)
      .map(({ metadata }) => playlistKey(metadata.webpageUrl ?? metadata.url))
  );
  const items: PlaylistSelection[] = [];
  let duplicates = 0;

  for (const index of [...new Set(indices)].sort((a, b) => a - b)) {
    const entry = entries[index];
    if (!entry || entry.unavailable || !isSingleVideoUrl(entry.url)) continue;
    const key = playlistKey(entry.url);
    const duplicate = seen.has(key);
    if (duplicate) duplicates++;
    seen.add(key);
    items.push({ index, entry, duplicate });
  }
  return { available: items.length, unavailable: indices.length - items.length, duplicates, items };
}
