import { create } from 'zustand';
import { DEFAULT_EXPORT_SETTINGS } from '../../../shared/defaults';
import { formatFileName, downloadDirectory } from '../../../shared/fileNaming';
import { audioPresets, videoPresets } from '../../../shared/exportPresets';
import { coerceExportSettingsForFormat } from '../../../shared/exportCompatibility';
import type { ExportPreferences } from '../../../shared/exportPreferences';
import { resolveVideoSelection } from '../../../shared/sourceFormats';
import type { AppSettings, ExportSettings, VideoMetadata } from '../../../shared/types';
import { buildOutputPath, getOutputDirectory } from '../lib/outputPath';

export type Content = 'exportSettings' | 'logs' | 'preferences' | null;
export type ActiveExportTarget =
  { type: 'preview' } | { type: 'queue'; itemId: string } | { type: 'history'; entryId: string };

type UiState = {
  activeContent: Content;
  activeExportTarget: ActiveExportTarget | null;
  previewExportSettings: ExportSettings;
  lastEditableExportSettings: ExportSettings;
  exportPreferences?: ExportPreferences;
  exportPreferencesError?: boolean;

  setActiveContent: (panel: Content) => void;
  setActiveExportTarget: (target: ActiveExportTarget | null) => void;
  initializePreviewExportSettings: (metadata: VideoMetadata, settings: AppSettings) => void;
  clearPreviewExportTarget: () => void;
  updatePreviewExportSettings: (update: Partial<ExportSettings>) => ExportSettings;
  setLastEditableExportSettings: (settings: ExportSettings) => void;
};

function createPreviewExportSettings(
  baseSettings: ExportSettings,
  metadata: VideoMetadata,
  settings: AppSettings,
  preferences?: ExportPreferences
): ExportSettings {
  const directory =
    settings.rememberLastDownloadLocation !== undefined && preferences
      ? downloadDirectory(settings)
      : (getOutputDirectory(baseSettings.savePath) ?? downloadDirectory(settings));
  const preset =
    preferences &&
    [...videoPresets, ...audioPresets, ...preferences.presets].find(
      (p) => p.id === settings.defaultExportPreset
    );
  const next = { ...baseSettings, ...(preset?.settings ?? preferences?.lastUsed) };
  if (
    preferences &&
    next.videoCodec === 'auto' &&
    settings.preferredVideoCodec &&
    settings.preferredVideoCodec !== 'auto'
  ) {
    next.videoCodec = coerceExportSettingsForFormat({
      ...next,
      videoCodec: settings.preferredVideoCodec
    }).videoCodec;
  }
  if (preferences && metadata.formats?.length)
    Object.assign(next, resolveVideoSelection(metadata, next));

  const duration = Math.floor(metadata.duration ?? 0);
  return {
    ...next,
    trimStartSeconds: 0,
    trimEndSeconds: Number.isFinite(duration) && duration > 0 ? duration : undefined,
    savePath: buildOutputPath(
      directory,
      formatFileName(settings.fileNameTemplate ?? '{title}', metadata, next),
      next.outputFormat
    )
  };
}

export const useUiStore = create<UiState>((set) => ({
  activeContent: 'exportSettings',
  activeExportTarget: null,
  previewExportSettings: DEFAULT_EXPORT_SETTINGS,
  lastEditableExportSettings: DEFAULT_EXPORT_SETTINGS,

  setActiveContent: (content) => set({ activeContent: content }),
  setActiveExportTarget: (target) => set({ activeExportTarget: target }),
  initializePreviewExportSettings: (metadata, settings) =>
    set((state) => ({
      activeExportTarget: { type: 'preview' },
      previewExportSettings: createPreviewExportSettings(
        state.lastEditableExportSettings,
        metadata,
        settings,
        state.exportPreferences
      )
    })),
  clearPreviewExportTarget: () =>
    set((state) => ({
      activeExportTarget:
        state.activeExportTarget?.type === 'preview' ? null : state.activeExportTarget,
      previewExportSettings: state.lastEditableExportSettings
    })),
  updatePreviewExportSettings: (update) => {
    let nextSettings = DEFAULT_EXPORT_SETTINGS;
    set((state) => {
      nextSettings = {
        ...state.previewExportSettings,
        ...update
      };
      return {
        previewExportSettings: nextSettings,
        lastEditableExportSettings: nextSettings
      };
    });
    return nextSettings;
  },
  setLastEditableExportSettings: (settings) => set({ lastEditableExportSettings: settings })
}));
