import { coerceExportSettingsForFormat } from '@shared/exportCompatibility';
import { sameExportOptions } from '@shared/exportPreferences';
import { FRAME_RATE_OPTIONS, RESOLUTION_OPTIONS, isAudioOnlyFormat } from '@shared/formatOptions';
import { normalizeTrimRange } from '@shared/trim';
import { resolveVideoSelection, sourceFrameRates, sourceHeights } from '@shared/sourceFormats';
import type { ExportSettings, VideoMetadata } from '@shared/types';
import { replaceOutputExtension } from '@renderer/lib/outputPath';

// Compare the media choices separately from the intended destination.
export function sameExport(a: ExportSettings, b: ExportSettings): boolean {
  return (
    sameExportOptions(a, b) &&
    a.trimStartSeconds === b.trimStartSeconds &&
    a.trimEndSeconds === b.trimEndSeconds
  );
}

// Include the current output target when it differs from available source
// choices. Playlist rows are resolved individually when downloaded.
function choicesWithTarget(
  choices: readonly number[],
  value?: number | 'auto'
): Array<number | 'auto'> {
  const options = new Set(choices);
  if (typeof value === 'number') options.add(value);
  return ['auto', ...[...options].sort((a, b) => a - b)];
}

export function getResolutionOptions(
  metadata: VideoMetadata | null,
  selected?: ExportSettings['resolution']
): Array<number | 'auto'> {
  if (metadata?.playlist || metadata?.playlistEntry)
    return choicesWithTarget([...RESOLUTION_OPTIONS, 2880, 3240, 4320], selected);
  return metadata
    ? choicesWithTarget(sourceHeights(metadata), selected)
    : ['auto', ...RESOLUTION_OPTIONS];
}

export function getFrameRateOptions(
  metadata: VideoMetadata | null,
  resolution: ExportSettings['resolution'] = 'auto',
  selected?: ExportSettings['frameRate']
): Array<number | 'auto'> {
  if (metadata?.playlist || metadata?.playlistEntry)
    return choicesWithTarget([24, 25, 30, 50, 60, 90, 120, 144, 240], selected);
  return metadata
    ? choicesWithTarget(sourceFrameRates(metadata, resolution), selected)
    : [...FRAME_RATE_OPTIONS];
}

export function normalizeExportSettings(
  settings: ExportSettings,
  metadata: VideoMetadata | null
): ExportSettings {
  const next = coerceExportSettingsForFormat(settings);

  if (isAudioOnlyFormat(next.outputFormat)) {
    next.resolution = 'auto';
    next.frameRate = 'auto';
    next.videoBitrate = 'auto';
  } else if (metadata && !metadata.playlist && !metadata.playlistEntry) {
    Object.assign(next, resolveVideoSelection(metadata, next));
  }

  if (metadata?.playlist) {
    next.trimStartSeconds = 0;
    next.trimEndSeconds = undefined;
  } else if (metadata?.duration != null && Number.isFinite(metadata.duration)) {
    const trim = normalizeTrimRange(next.trimStartSeconds, next.trimEndSeconds, metadata.duration);
    next.trimStartSeconds = trim.startSeconds;
    // A subsecond clip has no selectable whole-second range.
    next.trimEndSeconds = trim.endSeconds > 0 ? trim.endSeconds : undefined;
  }
  if (next.savePath) next.savePath = replaceOutputExtension(next.savePath, next.outputFormat);

  return next;
}
