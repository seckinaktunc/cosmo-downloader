import { extname } from 'node:path';
import type { DownloadStartRequest, ExportSettings, VideoMetadata } from '../../shared/types';
import { isAudioOnlyFormat } from '../../shared/formatOptions';
import { resolveSourceSelection, selectVideoStreams } from '../../shared/sourceFormats';
import { isSmallShareable } from '../../shared/exportPresets';
import {
  audioCodecMatches,
  videoCodecMatches,
  type MediaProbeResult,
  type MediaProbeStream
} from './mediaProbe';

export type DownloadPlan = {
  formatSelector: string;
  ytdlpMergeFormat?: string;
};

export type ProcessingPlan = {
  strategy: 'direct' | 'remux' | 'transcode';
  copyVideo: boolean;
  copyAudio: boolean;
  scaleHeight?: number;
  limitFrameRate?: number;
  preserveVariableRate?: boolean;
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
  const capped = isSmallShareable(settings);
  const source = capped ? { ...settings, ...resolveSourceSelection(metadata, settings) } : settings;
  const preferred = makeFormatSelector(source, selectVideoStreams(metadata, source));
  // Generic URLs can lose extractor fields between preview and download.
  // Only capped exports can safely fall back to an unconstrained stream.
  const fallback = 'bestvideo+bestaudio/best/bestvideo';
  return {
    formatSelector: capped && preferred !== fallback ? `${preferred}/${fallback}` : preferred,
    // A metadata entry only describes a candidate. yt-dlp can choose different
    // streams, so allow Matroska as a lossless intermediate when merging.
    ytdlpMergeFormat: isAudioOnlyFormat(output)
      ? undefined
      : output === 'mp4' || output === 'webm'
        ? `${output}/mkv`
        : 'mkv'
  };
}

function frameRate(ratio?: string): number | undefined {
  const [n, d] = ratio?.split('/').map(Number) ?? [];
  return n > 0 && d > 0 && Number.isFinite(n / d) ? n / d : undefined;
}

function displayHeight(video: MediaProbeStream): number | undefined {
  // FFmpeg autorotates before applying filters.
  const rotation = video.side_data_list?.find((data) => data.rotation)?.rotation ?? 0;
  return Math.abs(rotation % 180) === 90 ? video.width : video.height;
}

export function assertPresetLimits(settings: ExportSettings, probe: MediaProbeResult): void {
  if (!isSmallShareable(settings)) return;
  const video = probe.streams.find((s) => s.codec_type === 'video');
  if (!video) return;
  const height = displayHeight(video);
  const fps = frameRate(video.avg_frame_rate) ?? frameRate(video.r_frame_rate);
  if (!height || height > settings.resolution || !fps || fps > settings.frameRate + 0.01) {
    throw new Error('Could not verify the preset resolution and frame-rate limits.');
  }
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
  if (output === 'mkv' || output === 'webm') {
    const expected = output === 'mkv' ? 'matroska' : 'webm';
    if (names.includes('matroska') && names.includes('webm'))
      return probe.matroskaDocType === expected;
    return names.includes(expected);
  }
  const brand = probe.format?.tags?.major_brand?.trim();
  if (output === 'mov' && brand && brand !== 'qt') return false;
  if (output === 'mp4' && brand && /^(qt$|3g[p2]|mjp2)/i.test(brand)) return false;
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
  const capped = video && isSmallShareable(settings);
  const scaleHeight =
    capped && (displayHeight(video) ?? Infinity) > settings.resolution
      ? settings.resolution
      : undefined;
  const average = capped ? frameRate(video.avg_frame_rate) : undefined;
  const nominal = capped ? frameRate(video.r_frame_rate) : undefined;
  // A short 60 fps burst can be hidden by a low average. Avoid filling sparse
  // sections with duplicates just to establish a 30 fps presentation clock.
  const preserveVariableRate =
    capped &&
    average != null &&
    average <= settings.frameRate &&
    (nominal ?? 0) > settings.frameRate;
  const limitFrameRate =
    capped && (preserveVariableRate || (average ?? nominal ?? Infinity) > settings.frameRate)
      ? settings.frameRate
      : undefined;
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
    !scaleHeight &&
    !limitFrameRate &&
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
    copyAudio,
    scaleHeight,
    limitFrameRate,
    preserveVariableRate: preserveVariableRate || undefined
  };
}
