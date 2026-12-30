import { DEFAULT_EXPORT_SETTINGS } from './defaults';
import {
  AUDIO_BITRATE_OPTIONS,
  AUDIO_CODECS,
  OUTPUT_FORMATS,
  VIDEO_BITRATE_OPTIONS,
  VIDEO_CODECS
} from './formatOptions';
import type { ExportSettings } from './types';

export type ExportOptions = Omit<
  ExportSettings,
  'trimStartSeconds' | 'trimEndSeconds' | 'savePath'
>;

export type ExportPreset = {
  id: string;
  label: string;
  settings: ExportOptions;
};

export type ExportPreferences = {
  lastUsed: ExportOptions;
  presets: ExportPreset[];
};

// Only reusable choices belong in a preset. Never copy a file name, directory or trim range.
export function exportOptions(value: unknown): ExportOptions {
  const data = value as Partial<ExportOptions> | null;
  const defaults = DEFAULT_EXPORT_SETTINGS;
  return {
    outputFormat:
      OUTPUT_FORMATS.find((format) => format === data?.outputFormat) ?? defaults.outputFormat,
    videoCodec: VIDEO_CODECS.find((codec) => codec === data?.videoCodec) ?? defaults.videoCodec,
    audioCodec: AUDIO_CODECS.find((codec) => codec === data?.audioCodec) ?? defaults.audioCodec,
    resolution:
      typeof data?.resolution === 'number' &&
      Number.isSafeInteger(data.resolution) &&
      data.resolution > 0
        ? data.resolution
        : defaults.resolution,
    frameRate:
      typeof data?.frameRate === 'number' && Number.isFinite(data.frameRate) && data.frameRate > 0
        ? data.frameRate
        : defaults.frameRate,
    videoBitrate:
      VIDEO_BITRATE_OPTIONS.find((rate) => rate === data?.videoBitrate) ?? defaults.videoBitrate,
    audioBitrate:
      AUDIO_BITRATE_OPTIONS.find((rate) => rate === data?.audioBitrate) ?? defaults.audioBitrate
  };
}

const optionKeys = Object.keys(exportOptions(DEFAULT_EXPORT_SETTINGS)) as Array<
  keyof ExportOptions
>;

export function sameExportOptions(a: ExportOptions, b: ExportOptions): boolean {
  return optionKeys.every((key) => a[key] === b[key]);
}

export function readExportPreferences(value: unknown): ExportPreferences {
  const saved = value as Partial<ExportPreferences> | null;
  const presets: ExportPreset[] = [];
  if (Array.isArray(saved?.presets)) {
    for (const item of saved.presets) {
      if (
        typeof item?.id !== 'string' ||
        !item.id ||
        typeof item.label !== 'string' ||
        !item.label.trim() ||
        !item.settings ||
        typeof item.settings !== 'object' ||
        presets.some((preset) => preset.id === item.id)
      )
        continue;
      presets.push({
        id: item.id,
        label: item.label.trim(),
        settings: exportOptions(item.settings)
      });
    }
  }
  return { lastUsed: exportOptions(saved?.lastUsed), presets };
}
