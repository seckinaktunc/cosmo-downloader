import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestRules } from '@main/ipc/requestValidation';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { exportOptions } from '@shared/exportPreferences';
import { IPC_CHANNELS } from '@shared/ipc';
import { isTrimActive } from '@shared/trim';
import type { AppSettings, VideoMetadata } from '@shared/types';
import { normalizeExportSettings } from '@renderer/lib/exportSettings';
import { useUiStore } from '@renderer/stores/uiStore';

vi.mock('electron', () => ({ shell: {} }));

const settings: AppSettings = {
  hardwareAcceleration: true,
  automaticUpdates: true,
  createFolderPerDownload: false,
  defaultDownloadLocation: 'C:\\Users\\me\\Downloads',
  lastDownloadDirectory: 'C:\\Users\\me\\Downloads',
  interfaceLanguage: 'en_US',
  cookiesBrowser: 'none',
  alwaysOnTop: false,
  compactMode: false,
  clipboardPrefetchEnabled: true,
  cacheLimitMb: 50,
  historyLimitItems: 500,
  preferencesSectionsExpanded: {
    general: true,
    metadata: true
  }
};

function metadata(title: string, duration?: number): VideoMetadata {
  return {
    requestId: title,
    url: `https://example.com/${title}`,
    title,
    duration,
    containers: [],
    videoCodecs: [],
    audioCodecs: [],
    fpsOptions: [],
    formats: []
  };
}

beforeEach(() => {
  useUiStore.setState({
    activeExportTarget: null,
    exportPreferences: undefined,
    previewExportSettings: DEFAULT_EXPORT_SETTINGS,
    lastEditableExportSettings: DEFAULT_EXPORT_SETTINGS
  });
});

describe('useUiStore per-video export settings', () => {
  it('uses a default custom preset, preferred codec and generated name in the default folder', () => {
    useUiStore.setState({
      exportPreferences: {
        lastUsed: exportOptions({ outputFormat: 'webm' }),
        presets: [
          {
            id: 'custom',
            label: 'My format',
            settings: exportOptions({ outputFormat: 'mkv', resolution: 720 })
          }
        ]
      },
      lastEditableExportSettings: { ...DEFAULT_EXPORT_SETTINGS, savePath: '/earlier/Custom.mp4' }
    });
    useUiStore.getState().initializePreviewExportSettings(
      {
        ...metadata('First: take'),
        uploader: 'Cosmo',
        uploadDate: '20260915',
        mediaId: '123',
        playlistTitle: 'Sample',
        playlistIndex: 3
      },
      {
        ...settings,
        defaultDownloadLocation: '/downloads',
        lastDownloadDirectory: '/last',
        rememberLastDownloadLocation: false,
        defaultExportPreset: 'custom',
        preferredVideoCodec: 'h265',
        fileNameTemplate:
          '{playlist} {index} {date} {uploader} - {title} [{id}] {resolution} {format}'
      }
    );
    expect(useUiStore.getState().previewExportSettings).toMatchObject({
      outputFormat: 'mkv',
      videoCodec: 'h265',
      resolution: 720,
      savePath: '/downloads/Sample 03 2026-09-15 Cosmo - First take [123] 720p mkv.mkv'
    });
  });

  it('preserves explicit preset codecs and falls back to last used for deleted presets', () => {
    useUiStore.setState({
      exportPreferences: { lastUsed: exportOptions({ outputFormat: 'webm' }), presets: [] }
    });
    const options = {
      ...settings,
      rememberLastDownloadLocation: true,
      lastDownloadDirectory: '/last',
      preferredVideoCodec: 'h265' as const
    };
    useUiStore.getState().initializePreviewExportSettings(metadata('Video'), {
      ...options,
      defaultExportPreset: 'everyday-video'
    });
    expect(useUiStore.getState().previewExportSettings).toMatchObject({
      videoCodec: 'h264',
      savePath: '/last/Video.mp4'
    });
    useUiStore.getState().initializePreviewExportSettings(metadata('Other'), {
      ...options,
      defaultExportPreset: 'deleted'
    });
    expect(useUiStore.getState().previewExportSettings).toMatchObject({
      videoCodec: 'auto',
      savePath: '/last/Other.webm'
    });
  });

  it('resolves the current source before saving a fetch while keeping reusable choices', () => {
    const lastUsed = exportOptions({ resolution: 4320, frameRate: 119.88 });
    useUiStore.setState({ exportPreferences: { lastUsed, presets: [] } });
    const smaller = {
      ...metadata('Small'),
      formats: [{ id: 'small', extension: 'mp4', height: 966, fps: 30 }]
    };
    useUiStore.getState().initializePreviewExportSettings(smaller, settings);
    expect(useUiStore.getState().previewExportSettings).toMatchObject({
      resolution: 966,
      frameRate: 'auto'
    });
    expect(useUiStore.getState().exportPreferences?.lastUsed).toEqual(lastUsed);
  });

  it('keeps reusable choices across sources while resetting the title and trim range', () => {
    const lastUsed = exportOptions({
      outputFormat: 'webm',
      videoCodec: 'vp9',
      audioCodec: 'opus',
      resolution: 2160,
      frameRate: 60
    });
    useUiStore.setState({ exportPreferences: { lastUsed, presets: [] } });
    const ui = useUiStore.getState();
    ui.initializePreviewExportSettings(metadata('First', 120), settings);
    expect(useUiStore.getState().previewExportSettings).toMatchObject(lastUsed);
    ui.updatePreviewExportSettings({
      resolution: 720,
      frameRate: 30,
      trimStartSeconds: 15,
      trimEndSeconds: 60,
      savePath: '/custom/First.webm'
    });
    ui.clearPreviewExportTarget();
    ui.initializePreviewExportSettings(metadata('Second', 240), settings);
    expect(useUiStore.getState().previewExportSettings).toEqual({
      ...lastUsed,
      trimStartSeconds: 0,
      trimEndSeconds: 240,
      savePath: '/custom/Second.webm'
    });
  });

  it('initializes preview settings from the last editable settings', () => {
    const lastSettings = { ...DEFAULT_EXPORT_SETTINGS, outputFormat: 'mkv' as const };
    useUiStore.getState().setLastEditableExportSettings(lastSettings);

    useUiStore.getState().initializePreviewExportSettings(metadata('New Video'), settings);

    expect(useUiStore.getState().activeExportTarget).toEqual({ type: 'preview' });
    expect(useUiStore.getState().previewExportSettings).toEqual({
      ...lastSettings,
      savePath: 'C:\\Users\\me\\Downloads\\New Video.mkv'
    });
  });

  it('falls back to the default download location when there is no previous save path or last directory', () => {
    useUiStore.getState().initializePreviewExportSettings(metadata('New Video'), {
      ...settings,
      defaultDownloadLocation: '/Users/me/Downloads',
      lastDownloadDirectory: undefined
    });

    expect(useUiStore.getState().previewExportSettings.savePath).toBe(
      '/Users/me/Downloads/New Video.mp4'
    );
  });

  it('updates preview settings without mutating the default object', () => {
    useUiStore.getState().initializePreviewExportSettings(metadata('New Video'), settings);

    const nextSettings = useUiStore.getState().updatePreviewExportSettings({
      outputFormat: 'webm'
    });

    expect(nextSettings.outputFormat).toBe('webm');
    expect(useUiStore.getState().lastEditableExportSettings.outputFormat).toBe('webm');
    expect(DEFAULT_EXPORT_SETTINGS.outputFormat).toBe('mp4');
  });

  it('keeps the previous Windows directory and uses the new metadata title as the filename', () => {
    useUiStore.getState().setLastEditableExportSettings({
      ...DEFAULT_EXPORT_SETTINGS,
      savePath: 'C:\\Downloads\\Old Video.mp4'
    });

    useUiStore.getState().initializePreviewExportSettings(metadata('New Video'), settings);

    expect(useUiStore.getState().previewExportSettings.savePath).toBe(
      'C:\\Downloads\\New Video.mp4'
    );
  });

  it('keeps the previous POSIX directory and selected output format', () => {
    useUiStore.getState().setLastEditableExportSettings({
      ...DEFAULT_EXPORT_SETTINGS,
      outputFormat: 'mkv',
      savePath: '/Users/me/Downloads/Old.webm'
    });

    useUiStore.getState().initializePreviewExportSettings(metadata('New Video'), {
      ...settings,
      defaultDownloadLocation: '/Users/me/Downloads',
      lastDownloadDirectory: '/Users/me/Downloads'
    });

    expect(useUiStore.getState().previewExportSettings.savePath).toBe(
      '/Users/me/Downloads/New Video.mkv'
    );
  });

  it('sanitizes the new metadata title before building the preview save path', () => {
    useUiStore.getState().setLastEditableExportSettings({
      ...DEFAULT_EXPORT_SETTINGS,
      savePath: 'C:\\Downloads\\Old Video.mp4'
    });

    useUiStore
      .getState()
      .initializePreviewExportSettings(metadata('New: Video? <Final>.'), settings);

    expect(useUiStore.getState().previewExportSettings.savePath).toBe(
      'C:\\Downloads\\New Video Final.mp4'
    );
  });

  it('keeps the new basename when output format changes', () => {
    useUiStore.getState().setLastEditableExportSettings({
      ...DEFAULT_EXPORT_SETTINGS,
      savePath: 'C:\\Downloads\\Old Video.mp4'
    });
    useUiStore.getState().initializePreviewExportSettings(metadata('New Video'), settings);

    useUiStore.getState().updatePreviewExportSettings({
      savePath: 'C:\\Downloads\\New Video.webm',
      outputFormat: 'webm'
    });

    expect(useUiStore.getState().previewExportSettings.savePath).toBe(
      'C:\\Downloads\\New Video.webm'
    );
  });

  it('resets trim to the new video duration instead of carrying previous trim bounds', () => {
    useUiStore.getState().setLastEditableExportSettings({
      ...DEFAULT_EXPORT_SETTINGS,
      trimStartSeconds: 15,
      trimEndSeconds: 45
    });

    useUiStore.getState().initializePreviewExportSettings(metadata('New Video', 180), settings);

    expect(useUiStore.getState().previewExportSettings.trimStartSeconds).toBe(0);
    expect(useUiStore.getState().previewExportSettings.trimEndSeconds).toBe(180);
  });

  it.each([undefined, 0, 0.01, 0.999, 1, 1.25])(
    'can record and queue untrimmed media with duration %s before and after a format change',
    (duration) => {
      const source = metadata('short', duration);
      const defaults = createDefaultSettings(resolve('fake-downloads'));
      const ui = useUiStore.getState();
      ui.setLastEditableExportSettings({
        ...DEFAULT_EXPORT_SETTINGS,
        trimStartSeconds: 5,
        trimEndSeconds: 20
      });
      ui.initializePreviewExportSettings(source, defaults);
      const preview = useUiStore.getState().previewExportSettings;
      const changed = normalizeExportSettings({ ...preview, outputFormat: 'mkv' }, source);
      for (const exportSettings of [preview, changed]) {
        expect(exportSettings.trimStartSeconds).toBe(0);
        expect(exportSettings.trimEndSeconds).toBe(
          duration != null && duration >= 1 ? 1 : undefined
        );
        expect(isTrimActive(exportSettings, duration)).toBe(false);
        const request = { settings: defaults, metadata: source, exportSettings };
        expect(requestRules[IPC_CHANNELS.queue.add](request)).toBe(true);
        expect(requestRules[IPC_CHANNELS.download.start](request)).toBe(true);
        expect(
          requestRules[IPC_CHANNELS.history.recordFetch]({ ...request, status: 'fetched' })
        ).toBe(true);
      }
    }
  );

  it('does not clear queue or history targets when clearing preview state', () => {
    useUiStore.getState().setActiveExportTarget({ type: 'queue', itemId: 'queued' });

    useUiStore.getState().clearPreviewExportTarget();

    expect(useUiStore.getState().activeExportTarget).toEqual({
      type: 'queue',
      itemId: 'queued'
    });
  });
});
