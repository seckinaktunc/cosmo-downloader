import { join } from 'node:path';
import type {
  AppSettings,
  AudioCodec,
  DownloadStartRequest,
  OutputFormat,
  VideoCodec
} from '../../shared/types';
import { isAudioOnlyFormat } from '../../shared/formatOptions';
import { isSmallShareable } from '../../shared/exportPresets';
import { selectVideoStreams } from '../../shared/sourceFormats';
import {
  formatTimecode,
  isTrimActive,
  normalizeTrimRange,
  type NormalizedTrimRange
} from '../../shared/trim';
import { OUTPUT_PREFIX } from './downloadFiles';
import type { DownloadPlan, ProcessingPlan } from './formatPlanner';
import { YTDLP_FORMATS_TEMPLATE, YTDLP_PROGRESS_TEMPLATE } from './progressParser';

function getAudioEncoder(codec: AudioCodec, outputFormat: OutputFormat): string {
  if (outputFormat === 'wav') return 'pcm_s16le';
  if (codec === 'mp3' || outputFormat === 'mp3') return 'libmp3lame';
  if (codec === 'opus' || (codec === 'auto' && outputFormat === 'webm')) return 'libopus';
  if (codec === 'vorbis') return 'libvorbis';
  return 'aac';
}

type Encoding = AppSettings['gpuVideoEncoding'];

function getVideoEncoder(
  codec: VideoCodec,
  outputFormat: OutputFormat,
  encoding: Encoding
): string {
  if (outputFormat === 'webm' && codec !== 'av1') codec = 'vp9';
  if (codec === 'prores') return 'prores_ks';
  const prefix = codec === 'h265' ? 'hevc' : codec === 'auto' ? 'h264' : codec;
  if (encoding === 'qsv' || encoding === 'vaapi') return `${prefix}_${encoding}`;
  if (codec !== 'vp9') {
    if (encoding === 'nvenc' || encoding === 'amf') return `${prefix}_${encoding}`;
    if (encoding === 'videotoolbox' && codec !== 'av1') return `${prefix}_videotoolbox`;
  }
  if (codec === 'av1') return 'libaom-av1';
  if (codec === 'vp9') return 'libvpx-vp9';
  if (codec === 'h265') return 'libx265';
  return 'libx264';
}

function appendVideoEncoderOptions(args: string[], encoder: string): void {
  if (encoder === 'libx264' || encoder === 'libx265') {
    args.push('-preset', 'veryfast');
  }

  if (encoder === 'libvpx-vp9') {
    args.push('-deadline', 'good', '-cpu-used', '4');
  }

  if (encoder === 'libaom-av1') {
    args.push('-cpu-used', '6');
  }
}

function getYtDlpJsRuntimeArg(denoPath: string): string {
  return `deno:${denoPath}`;
}

export function getFfmpegTrimRange(request: DownloadStartRequest): NormalizedTrimRange | null {
  if (!isTrimActive(request.exportSettings, request.metadata.duration)) {
    return null;
  }

  return normalizeTrimRange(
    request.exportSettings.trimStartSeconds,
    request.exportSettings.trimEndSeconds,
    request.metadata.duration ?? 0
  );
}

export function hasRequestedTrimWithoutDuration(request: DownloadStartRequest): boolean {
  return (
    (request.metadata.duration == null || request.metadata.duration <= 0) &&
    (request.exportSettings.trimStartSeconds > 0 || request.exportSettings.trimEndSeconds != null)
  );
}

export function getTrimDurationSeconds(trimRange: NormalizedTrimRange | null): number | undefined {
  if (!trimRange) {
    return undefined;
  }

  return Math.max(0, trimRange.endSeconds - trimRange.startSeconds);
}

function appendFfmpegInputArgs(
  args: string[],
  request: DownloadStartRequest,
  inputPath: string,
  trimRange: NormalizedTrimRange | null,
  useHardwareAcceleration: boolean
): void {
  if (useHardwareAcceleration && request.settings.hardwareAcceleration) {
    args.push('-hwaccel', 'auto');
  }

  if (trimRange) {
    args.push('-ss', formatTimecode(trimRange.startSeconds));
  }

  args.push('-i', inputPath);

  const trimDuration = getTrimDurationSeconds(trimRange);
  if (trimDuration != null) {
    args.push('-t', formatTimecode(trimDuration));
  }
}

export function buildFfmpegTranscodeArgs(
  request: DownloadStartRequest,
  inputPath: string,
  outputPath: string,
  trimRange: NormalizedTrimRange | null = null,
  encoding: Encoding = request.settings.gpuVideoEncoding,
  processing?: ProcessingPlan
): string[] {
  const args = ['-hide_banner', '-y', '-xerror'];
  const audioOnly = isAudioOnlyFormat(request.exportSettings.outputFormat);
  const videoEncoder =
    processing?.copyVideo && !trimRange
      ? 'copy'
      : getVideoEncoder(
          request.exportSettings.videoCodec,
          request.exportSettings.outputFormat,
          encoding
        );
  const audioEncoder =
    processing?.copyAudio && !trimRange
      ? 'copy'
      : getAudioEncoder(request.exportSettings.audioCodec, request.exportSettings.outputFormat);
  const vaapi = !audioOnly && videoEncoder.endsWith('_vaapi');
  if (vaapi) args.push('-vaapi_device', '/dev/dri/renderD128');
  appendFfmpegInputArgs(
    args,
    request,
    inputPath,
    trimRange,
    !audioOnly && !vaapi && videoEncoder !== 'copy' && encoding !== 'cpu'
  );

  if (audioOnly) {
    args.push('-vn', '-map', '0:a:0');
  } else {
    args.push('-map', '0:V:0?', '-map', '0:a:0?');
    const filters: string[] = [];
    if (processing?.scaleHeight) {
      filters.push(`scale=-2:'min(ih,${processing.scaleHeight})'`);
    }
    if (processing?.limitFrameRate) {
      if (processing.preserveVariableRate) {
        args.push('-fps_mode', 'vfr', '-enc_time_base:v', `1:${processing.limitFrameRate}`);
      } else {
        filters.push(`fps='min(source_fps,${processing.limitFrameRate})'`);
      }
    }
    if (vaapi) filters.push('format=nv12', 'hwupload');
    if (filters.length) args.push('-vf', filters.join(','));
    args.push('-c:v', videoEncoder);
    appendVideoEncoderOptions(args, videoEncoder);
    if (request.exportSettings.videoBitrate !== 'auto') {
      args.push('-b:v', `${request.exportSettings.videoBitrate}M`);
    }
  }
  args.push('-c:a', audioEncoder);
  if (request.exportSettings.audioBitrate !== 'auto') {
    args.push('-b:a', `${request.exportSettings.audioBitrate}k`);
  }

  if (
    !isSmallShareable(request.exportSettings) &&
    request.exportSettings.frameRate !== 'auto' &&
    !isAudioOnlyFormat(request.exportSettings.outputFormat) &&
    selectVideoStreams(request.metadata, request.exportSettings).rateMode === 'convert'
  ) {
    args.push('-r', String(request.exportSettings.frameRate));
  }

  args.push('-progress', 'pipe:1', '-nostats', outputPath);
  return args;
}

export function buildYtDlpArgs({
  tempDir,
  ffmpegDirectory,
  denoPath,
  request,
  plan
}: {
  tempDir: string;
  ffmpegDirectory: string;
  denoPath: string;
  request: DownloadStartRequest;
  plan: DownloadPlan;
}): string[] {
  const args = [
    '--ignore-config',
    '--no-js-runtimes',
    '--js-runtimes',
    getYtDlpJsRuntimeArg(denoPath),
    '--no-playlist',
    '--abort-on-unavailable-fragments',
    '--encoding',
    'utf-8',
    '--print',
    `after_move:${OUTPUT_PREFIX}%(filepath)j`,
    '--print',
    YTDLP_FORMATS_TEMPLATE,
    '--no-simulate',
    '--no-quiet',
    '--newline',
    '--progress',
    '--progress-template',
    YTDLP_PROGRESS_TEMPLATE,
    '--ffmpeg-location',
    ffmpegDirectory,
    '-f',
    plan.formatSelector,
    '-o',
    join(tempDir.replaceAll('%', '%%'), 'source.%(ext)s')
  ];

  if (plan.ytdlpMergeFormat != null) {
    args.push('--merge-output-format', plan.ytdlpMergeFormat);
  }

  if (request.settings.cookiesBrowser !== 'none') {
    args.push('--cookies-from-browser', request.settings.cookiesBrowser);
  }

  const { speedLimitMbps, retryFailedDownloads } = request.settings;
  if (speedLimitMbps && Number.isFinite(speedLimitMbps) && speedLimitMbps > 0) {
    args.push('--limit-rate', String(Math.round(speedLimitMbps * 1_000_000)));
  }
  if (retryFailedDownloads != null) {
    // Let yt-dlp resume partial transfers and distinguish transient failures from permanent ones.
    const retries = String(retryFailedDownloads);
    args.push(
      '--retries',
      retries,
      '--fragment-retries',
      retries,
      '--extractor-retries',
      retries,
      '--retry-sleep',
      'http:exp=1:8',
      '--retry-sleep',
      'fragment:exp=1:8'
    );
  }

  args.push('--', request.metadata.url);

  return args;
}
