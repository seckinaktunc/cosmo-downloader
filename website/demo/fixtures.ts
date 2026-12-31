import { RESOLUTION_OPTIONS } from '@shared/formatOptions';
import { playlistKey } from '@shared/playlist';
import { isSingleVideoUrl } from '@shared/url';
import type { SearchItem } from '@shared/search';
import type { VideoMetadata } from '@shared/types';
import coast from './moonlit-coast.svg?inline';
import city from './night-transit.svg?inline';

export const DEMO_URL = 'https://www.youtube.com/watch?v=vLgaH96XP7o';
export const DEMO_TITLE = 'Catharsis';
const artwork = '/demothumbnail.jpg';

// Addresses identify local samples. Neither searches nor previews leave the demo.
const catalog: SearchItem[] = [
  {
    id: 'vLgaH96XP7o',
    title: DEMO_TITLE,
    url: DEMO_URL,
    uploader: 'Seçkin Aktunç – Topic',
    duration: 168,
    thumbnail: artwork
  },
  {
    id: 'coast',
    title: 'Moonlit Coast',
    url: 'https://demo.invalid/coast',
    uploader: 'Cosmo Demo',
    duration: 92,
    thumbnail: coast
  },
  {
    id: 'city',
    title: 'Night Transit',
    url: 'https://demo.invalid/city',
    uploader: 'Cosmo Demo',
    duration: 230,
    thumbnail: city
  }
];

export function findSamples(query: string): SearchItem[] {
  const words = query.trim().toLowerCase().split(/\s+/);
  const matches = catalog.filter(({ title, uploader }) => {
    const text = [title, uploader].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
  return matches.length ? matches : catalog;
}

export function isSampleArtwork(url: string): boolean {
  return catalog.some((item) => item.thumbnail === url);
}

export function sampleMetadata(url: string, requestId: string): VideoMetadata | undefined {
  if (!isSingleVideoUrl(url)) return;
  const key = playlistKey(url);
  const match = catalog.find((item) => playlistKey(item.url) === key);
  // Keep user links out of simulated logs and history. Label the substitute in the preview.
  const sample = match ?? catalog[0];
  if (!sample?.duration) return;
  const { duration, thumbnail, id } = sample;
  const isSong = sample.url === DEMO_URL;
  return {
    requestId,
    mediaId: id,
    title: match ? sample.title : DEMO_TITLE + ' (demo sample)',
    uploader: sample.uploader,
    platform: isSong ? 'YouTube' : 'Cosmo Demo',
    uploadDate: isSong ? '20250117' : undefined,
    description: !match
      ? 'The demo uses a local sample for this link. No media or metadata was requested.'
      : isSong
        ? 'Catharsis · Seçkin Aktunç\n\nReleased on 2025-01-17.'
        : 'An example video from the Cosmo demo library.',
    thumbnail,
    url: sample.url,
    webpageUrl: sample.url,
    duration,
    fetchedAt: new Date().toISOString(),
    maxResolution: 2160,
    containers: ['mp4', 'webm', 'm4a'],
    videoCodecs: ['h264', 'vp9'],
    audioCodecs: ['aac'],
    fpsOptions: [30, 60],
    formats: [
      ...RESOLUTION_OPTIONS.map((height) => ({
        id: 'video-' + height,
        extension: height > 1080 ? 'webm' : 'mp4',
        width: Math.round((height * 16) / 9),
        height,
        fps: height >= 1080 ? 60 : 30,
        videoCodec: height > 1080 ? 'vp9' : 'h264',
        audioCodec: 'none',
        filesizeApprox: Math.round(duration * height * 700)
      })),
      {
        id: 'audio',
        extension: 'm4a',
        videoCodec: 'none',
        audioCodec: 'aac',
        audioBitrate: 192,
        filesizeApprox: duration * 24_000
      }
    ],
    // Static cover art, so a single frame covers the entire timeline.
    scrubPreview: thumbnail
      ? {
          kind: 'storyboard',
          tileWidth: 320,
          tileHeight: 180,
          columns: 1,
          rows: 1,
          frameRate: 1 / duration,
          frameStepSeconds: duration,
          totalDurationSeconds: duration,
          fragments: [{ url: thumbnail, durationSeconds: duration, frameCount: 1 }]
        }
      : undefined
  };
}
