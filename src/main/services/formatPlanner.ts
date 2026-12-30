import { extname } from 'node:path';
import type { DownloadStartRequest, ExportSettings, VideoMetadata } from '../../shared/types';
import { isAudioOnlyFormat } from '../../shared/formatOptions';
import { selectVideoStreams } from '../../shared/sourceFormats';
import { audioCodecMatches, videoCodecMatches, type MediaProbeResult } from './mediaProbe';

export type DownloadPlan = {
  formatSelector: string;
  ytdlpMergeFormat?: string;
};

export type ProcessingPlan = {
  strategy: 'direct' | 'remux' | 'transcode';
  copyVideo: boolean;
  copyAudio: boolean;
};

// FFprobe reports decoder names, not the friendly aliases shown in settings.
// Matroska can preserve either stream without these narrower container rules.
const passthrough: Record<
  Exclude<ExportSettings['outputFormat'], 'mkv'>,
  { video: string[]; audio: string[] }
> = {
  mp4: { video: ['h264', 'hevc', 'av1'], audio: ['aac', 'mp3'] },
  mov: { video: ['h264', 'hevc', 'prores'], audio: ['aac', 'mp3', 'alac'] },
  webm: { video: ['vp8', 'vp9', 'av1'], audio: ['opus', 'vorbis'] },
  mp3: { video: [], audio: ['mp3'] },
  wav: { video: [], audio: ['pcm_s16le'] }
};

function makeFormatSelector(
  settings: ExportSettings,
  { exactHeight, rateMode }: ReturnType<typeof selectVideoStreams>
): string {
  if (isAudioOnlyFormat(settings.outputFormat)) {
    return 'bestaudio/best';
  }

  const height =
    settings.resolution === 'auto'
      ? ''
      : `[height${exactHeight ? '=' : '<='}${settings.resolution}]`;
  const filter = height + (rateMode === 'source' ? `[fps=${settings.frameRate}]` : '');
  const fallback =
    !filter || exactHeight || rateMode === 'source'
      ? `bestvideo${filter}`
      : `best/bestvideo${filter}`;
  return `bestvideo${filter}+bestaudio/best${filter}/${fallback}`;
}

export function createDownloadPlan(
  metadata: VideoMetadata,
  settings: ExportSettings
): DownloadPlan {
  const output = settings.outputFormat;
  return {
    formatSelector: makeFormatSelector(settings, selectVideoStreams(metadata, settings)),
    // A metadata entry only describes a candidate. yt-dlp can choose different
    // streams, so allow Matroska as a lossless intermediate when merging.
    ytdlpMergeFormat: isAudioOnlyFormat(output)
      ? undefined
      : output === 'mp4' || output === 'webm'
        ? `${output}/mkv`
        : 'mkv'
  };
}

export function matchesContainer(
  filePath: string,
  probe: MediaProbeResult,
  output: ExportSettings['outputFormat']
): boolean {
  const names = probe.format?.format_name?.split(',') ?? [];
  // FFprobe groups related formats under one demuxer. Check both the final
  // extension and the major brand for QuickTime versus MP4.
  if (extname(filePath).toLowerCase() !== '.' + output) return false;
  if (output === 'mkv') return names.includes('matroska');
  const brand = probe.format?.tags?.major_brand?.trim();
  if (output === 'mov' && brand && brand !== 'qt') return false;
  if (output === 'mp4' && brand === 'qt') return false;
  return names.includes(output);
}

export function assertRequiredStreams(
  request: DownloadStartRequest,
  probe: MediaProbeResult,
  source?: MediaProbeResult
): void {
  const { metadata, exportSettings: settings } = request;
  const audioOnly = isAudioOnlyFormat(settings.outputFormat);
  const audioSource =
    metadata.formats.length > 0 &&
    metadata.formats.every((f) => f.videoCodec === 'none' || f.extension === 'mhtml');
  const requiresVideo =
    !audioOnly &&
    (!audioSource ||
      settings.videoCodec !== 'auto' ||
      source?.streams.some((s) => s.codec_type === 'video'));
  const requiresAudio =
    audioOnly ||
    audioSource ||
    settings.audioCodec !== 'auto' ||
    metadata.audioCodecs.some((codec) => codec !== 'none' && codec !== 'unknown') ||
    source?.streams.some((s) => s.codec_type === 'audio');
  if (requiresVideo && !probe.streams.some((s) => s.codec_type === 'video' && s.codec_name)) {
    throw new Error('Expected media with a video stream.');
  }
  if (requiresAudio && !probe.streams.some((s) => s.codec_type === 'audio' && s.codec_name)) {
    throw new Error('Expected media with an audio stream.');
  }
}

// Decide only after probing the downloaded file. Bitrate, encoder and frame
// rate changes to one stream should not re-encode its compatible counterpart.
export function planProcessing(
  request: DownloadStartRequest,
  filePath: string,
  probe: MediaProbeResult,
  trimmed: boolean
): ProcessingPlan {
  const { exportSettings: settings } = request;
  const output = settings.outputFormat;
  const audioOnly = isAudioOnlyFormat(output);
  const video = probe.streams.find((s) => s.codec_type === 'video');
  const audio = probe.streams.find((s) => s.codec_type === 'audio');
  const videoCompatible =
    output === 'mkv' || passthrough[output].video.includes(video?.codec_name ?? '');
  const audioCompatible =
    output === 'mkv' ||
    passthrough[output].audio.includes(audio?.codec_name ?? '') ||
    (output === 'mov' && audio?.codec_name?.startsWith('pcm_'));
  const copyVideo =
    !audioOnly &&
    !!video &&
    !trimmed &&
    videoCompatible &&
    settings.videoBitrate === 'auto' &&
    videoCodecMatches(video, settings.videoCodec) &&
    selectVideoStreams(request.metadata, settings).rateMode !== 'convert';
  const copyAudio =
    !!audio &&
    !trimmed &&
    !!audioCompatible &&
    settings.audioBitrate === 'auto' &&
    audioCodecMatches(audio, settings.audioCodec);
  const transcode = (!audioOnly && video && !copyVideo) || (audio && !copyAudio);
  const remux = (audioOnly && video) || !matchesContainer(filePath, probe, output);
  return {
    strategy: transcode ? 'transcode' : remux ? 'remux' : 'direct',
    copyVideo,
    copyAudio
  };
}
