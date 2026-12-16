import { isAudioOnlyFormat } from '../../../../shared/formatOptions';
import { normalizeTrimRange } from '../../../../shared/trim';
import type {
  DownloadHistoryEntry,
  ExportSettings,
  QueueItem,
  VideoFormat,
  VideoMetadata
} from '../../../../shared/types';

export function mediaTimestamp(item: DownloadHistoryEntry | QueueItem): string {
  // Editing a fetched item's export settings also changes updatedAt.
  return item.status === 'completed' ? item.updatedAt : (item.metadata.fetchedAt ?? item.createdAt);
}

function streamSize(format?: VideoFormat): number | undefined {
  const bytes = format?.filesize || format?.filesizeApprox;
  return bytes && bytes > 0 && Number.isFinite(bytes) ? bytes : undefined;
}

export function estimateFileSize(
  { formats = [], duration }: VideoMetadata,
  settings: ExportSettings
): number | undefined {
  // PCM size depends on the source sample rate and channel count, which we don't store.
  if (settings.outputFormat === 'wav') return undefined;

  const { startSeconds, endSeconds } = normalizeTrimRange(
    settings.trimStartSeconds,
    settings.trimEndSeconds,
    duration ?? 0
  );
  const seconds = endSeconds - startSeconds;
  const fraction = seconds && duration ? seconds / Math.floor(duration) : 1;
  const audio = formats
    .filter((format) => format.videoCodec === 'none' && format.audioCodec !== 'none')
    .sort(
      (a, b) =>
        (b.audioBitrate ?? 0) - (a.audioBitrate ?? 0) || (streamSize(b) ?? 0) - (streamSize(a) ?? 0)
    )[0];
  const audioSize = streamSize(audio);
  const audioRate = settings.audioBitrate === 'auto' ? audio?.audioBitrate : settings.audioBitrate;
  const audioBytes =
    audioSize && settings.audioBitrate === 'auto'
      ? audioSize * fraction
      : audioRate && seconds
        ? (audioRate * 1000 * seconds) / 8
        : undefined;
  if (isAudioOnlyFormat(settings.outputFormat)) return audioBytes;

  if (seconds && settings.videoBitrate !== 'auto') {
    return (settings.videoBitrate * 1_000_000 * seconds) / 8 + (audioBytes ?? 0);
  }

  const maxHeight = settings.resolution === 'auto' ? Infinity : settings.resolution;
  const video = formats
    .filter((format) => format.videoCodec !== 'none' && (format.height ?? 0) <= maxHeight)
    .sort(
      (a, b) => (b.height ?? 0) - (a.height ?? 0) || (streamSize(b) ?? 0) - (streamSize(a) ?? 0)
    )[0];
  const videoSize = streamSize(video);
  if (!videoSize) return undefined;

  // Only add a separate audio stream when the video doesn't already contain one.
  return videoSize * fraction + (video.audioCodec === 'none' ? (audioBytes ?? 0) : 0);
}
