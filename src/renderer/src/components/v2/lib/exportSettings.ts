import { coerceExportSettingsForFormat } from '../../../../../shared/exportCompatibility';
import {
  FRAME_RATE_OPTIONS,
  RESOLUTION_OPTIONS,
  isAudioOnlyFormat
} from '../../../../../shared/formatOptions';
import { normalizeTrimRange } from '../../../../../shared/trim';
import type { ExportSettings, VideoMetadata } from '../../../../../shared/types';
import { replaceOutputExtension } from '@renderer/lib/outputPath';

export function getResolutionOptions(metadata: VideoMetadata | null): Array<number | 'auto'> {
  return [
    'auto',
    ...RESOLUTION_OPTIONS.filter((resolution) => resolution <= (metadata?.maxResolution ?? 2160))
  ];
}

export function getFrameRateOptions(metadata: VideoMetadata | null): Array<number | 'auto'> {
  const maxFps = Math.max(0, ...(metadata?.fpsOptions ?? []));
  return FRAME_RATE_OPTIONS.filter(
    (option) => option === 'auto' || maxFps === 0 || option <= maxFps
  );
}

export function normalizeExportSettings(
  settings: ExportSettings,
  metadata: VideoMetadata | null
): ExportSettings {
  const next = coerceExportSettingsForFormat(settings);
  const resolutionOptions = getResolutionOptions(metadata);

  if (isAudioOnlyFormat(next.outputFormat)) {
    next.resolution = 'auto';
    next.frameRate = 'auto';
    next.videoBitrate = 'auto';
  } else {
    if (!resolutionOptions.includes(next.resolution)) {
      next.resolution = resolutionOptions[resolutionOptions.length - 1];
    }
    if (!getFrameRateOptions(metadata).includes(next.frameRate)) next.frameRate = 'auto';
  }

  if (metadata?.duration != null && Number.isFinite(metadata.duration) && metadata.duration > 0) {
    const trim = normalizeTrimRange(next.trimStartSeconds, next.trimEndSeconds, metadata.duration);
    next.trimStartSeconds = trim.startSeconds;
    next.trimEndSeconds = trim.endSeconds;
  }
  if (next.savePath) next.savePath = replaceOutputExtension(next.savePath, next.outputFormat);

  return next;
}
