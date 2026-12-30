import { createDefaultSettings } from '../../shared/defaults';
import type { AppSettings, VideoMetadata } from '../../shared/types';
import { mergeSettings } from './settingsService';
import { normalizePreviewHeaders } from './previewHeaders';

const isText = (v: unknown): v is string => typeof v === 'string';
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter(isText) : []);
const web = (v: unknown): v is string => isText(v) && /^https?:\/\//i.test(v) && URL.canParse(v);

export function savedSettings(input: unknown): AppSettings {
  const location =
    input && typeof input === 'object' && 'defaultDownloadLocation' in input
      ? input.defaultDownloadLocation
      : undefined;
  const defaults = createDefaultSettings(isText(location) ? location : '');
  return mergeSettings({ ...defaults, cookiesBrowser: 'none' }, input);
}

// Preserve older records that lack derived arrays. Never treat a malformed
// collection as a single video, or carry untyped values into a React child.
export function savedMetadata(data: Record<string, unknown>, id: string): VideoMetadata | null {
  if (!web(data.url)) return null;
  const result: VideoMetadata = {
    requestId: isText(data.requestId) && data.requestId ? data.requestId : id,
    title: isText(data.title) && data.title ? data.title : data.url,
    url: data.url,
    containers: strings(data.containers),
    audioCodecs: strings(data.audioCodecs),
    videoCodecs: strings(data.videoCodecs),
    fpsOptions: Array.isArray(data.fpsOptions) ? data.fpsOptions.filter(positive) : [],
    formats: []
  };
  for (const key of [
    'mediaId',
    'uploadDate',
    'playlistTitle',
    'fetchLogPath',
    'fetchedAt',
    'platform',
    'uploader',
    'description'
  ] as const) {
    if (isText(data[key])) result[key] = data[key];
  }
  for (const key of ['webpageUrl', 'thumbnail', 'uploaderUrl'] as const)
    if (web(data[key])) result[key] = data[key];
  for (const key of ['playlistIndex', 'duration', 'maxResolution'] as const)
    if (positive(data[key])) result[key] = data[key];
  if (data.playlistEntry === true) result.playlistEntry = true;
  if (Array.isArray(data.formats))
    for (const item of data.formats) {
      if (!isText(item?.id) || !isText(item?.extension)) continue;
      const format: VideoMetadata['formats'][number] = { id: item.id, extension: item.extension };
      for (const key of [
        'width',
        'height',
        'fps',
        'audioBitrate',
        'filesize',
        'filesizeApprox'
      ] as const)
        if (positive(item[key])) format[key] = item[key];
      for (const key of [
        'container',
        'resolution',
        'videoCodec',
        'audioCodec',
        'protocol'
      ] as const)
        if (isText(item[key])) format[key] = item[key];
      result.formats.push(format);
    }
  if (data.playlist != null) {
    if (
      typeof data.playlist !== 'object' ||
      !('entries' in data.playlist) ||
      !Array.isArray(data.playlist.entries)
    )
      return null;
    result.playlist = {
      entries: data.playlist.entries.filter(
        (item) =>
          isText(item?.id) &&
          isText(item.title) &&
          (web(item.url) || (item.unavailable === true && item.url === '')) &&
          (item.uploader == null || isText(item.uploader)) &&
          (item.thumbnail == null || web(item.thumbnail)) &&
          (item.duration == null || positive(item.duration))
      )
    };
  }
  const preview = data.scrubPreview as
    Partial<NonNullable<VideoMetadata['scrubPreview']>> | undefined;
  if (
    preview?.kind === 'storyboard' &&
    [
      preview.tileWidth,
      preview.tileHeight,
      preview.columns,
      preview.rows,
      preview.frameRate,
      preview.frameStepSeconds,
      preview.totalDurationSeconds
    ].every(positive) &&
    Array.isArray(preview.fragments) &&
    preview.fragments.every(
      (item) => web(item?.url) && positive(item.frameCount) && positive(item.durationSeconds)
    )
  )
    result.scrubPreview = {
      ...preview,
      headers: normalizePreviewHeaders(preview.headers)
    } as NonNullable<VideoMetadata['scrubPreview']>;
  return result;
}
