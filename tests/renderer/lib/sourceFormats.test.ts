import { describe, expect, it } from 'vitest';
import { DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { readExportPreferences } from '@shared/exportPreferences';
import { videoPresets } from '@shared/exportPresets';
import type { VideoMetadata } from '@shared/types';
import {
  getFrameRateOptions,
  getResolutionOptions,
  normalizeExportSettings
} from '@renderer/lib/exportSettings';
import { estimateFileSize } from '@renderer/lib/mediaDetails';

const source: VideoMetadata = {
  requestId: 'sample',
  title: 'Sample',
  url: 'https://example.org/sample',
  containers: [],
  videoCodecs: [],
  audioCodecs: [],
  fpsOptions: [30, 119.88, 240],
  formats: [
    { id: '8k', extension: 'webm', height: 4320, fps: 30, filesize: 1500 },
    { id: 'high', extension: 'mp4', height: 2880, fps: 119.88, filesize: 1200 },
    { id: 'high-2', extension: 'webm', height: 2880, fps: 119.88 },
    { id: 'normal', extension: 'mp4', height: 2880, fps: 30 },
    { id: 'custom', extension: 'mp4', height: 962, fps: 240 },
    { id: 'audio', extension: 'm4a', videoCodec: 'none', height: 10, fps: 9 },
    { id: 'storyboard', extension: 'mhtml', height: 90, fps: 0.1 }
  ]
};

describe('source video options', () => {
  it('keeps the Small & Shareable limits on an unavailable source pair without changing manual choices', () => {
    const preset = videoPresets.find((entry) => entry.id === 'small-shareable')!;
    const options = { ...DEFAULT_EXPORT_SETTINGS, ...preset.settings };
    for (const media of [source, { ...source, formats: [], fpsOptions: [] }]) {
      const selected = normalizeExportSettings(options, media);
      expect(selected).toMatchObject({ resolution: 720, frameRate: 30 });
      expect(getResolutionOptions(media, selected.resolution)).toContain(720);
      expect(getFrameRateOptions(media, selected.resolution, selected.frameRate)).toContain(30);
      expect(normalizeExportSettings(selected, media)).toEqual(selected);
    }
    expect(normalizeExportSettings({ ...options, resolution: 962 }, source)).toMatchObject({
      resolution: 962,
      frameRate: 'auto'
    });
    expect(normalizeExportSettings({ ...options, frameRate: 'auto' }, source)).toMatchObject({
      resolution: 962,
      frameRate: 'auto'
    });
  });

  it('uses distinct, sorted stream heights and only the frame rates for that height', () => {
    expect(getResolutionOptions(source)).toEqual(['auto', 962, 2880, 4320]);
    expect(getFrameRateOptions(source)).toEqual(['auto', 30, 119.88, 240]);
    expect(getFrameRateOptions(source, 2880)).toEqual(['auto', 30, 119.88]);
    expect(getFrameRateOptions(source, 4320)).toEqual(['auto', 30]);
  });

  it('keeps the idle placeholders and avoids guessing options for an unknown stream', () => {
    expect(getResolutionOptions(null)).toContain(2160);
    expect(getFrameRateOptions(null)).toContain(60);
    const unknown = { ...source, formats: [], fpsOptions: [] };
    expect(getResolutionOptions(unknown)).toEqual(['auto']);
    expect(getFrameRateOptions(unknown)).toEqual(['auto']);
  });

  it('preserves source choices across saved presets, constraining only the current export', () => {
    const settings = { ...DEFAULT_EXPORT_SETTINGS, resolution: 2880, frameRate: 119.88 };
    const prefs = readExportPreferences({
      lastUsed: settings,
      presets: [{ id: '1', label: 'Slow motion', settings }]
    });
    expect(prefs.lastUsed).toMatchObject({ resolution: 2880, frameRate: 119.88 });
    expect(prefs.presets[0].settings).toEqual(prefs.lastUsed);
    expect(normalizeExportSettings(settings, null)).toEqual(settings);
    expect(normalizeExportSettings(settings, source)).toEqual(settings);
    expect(normalizeExportSettings({ ...settings, resolution: 4320 }, source)).toMatchObject({
      resolution: 4320,
      frameRate: 'auto'
    });
    expect(normalizeExportSettings({ ...settings, resolution: 2160 }, source)).toMatchObject({
      resolution: 962,
      frameRate: 'auto'
    });
  });

  it('retains playlist quality targets for each item and clears the previous video trim', () => {
    const playlist = { ...source, formats: [], fpsOptions: [], playlist: { entries: [] } };
    const settings = {
      ...DEFAULT_EXPORT_SETTINGS,
      resolution: 4320,
      frameRate: 120,
      trimStartSeconds: 10,
      trimEndSeconds: 90
    };
    expect(getResolutionOptions(playlist)).toContain(4320);
    expect(getFrameRateOptions(playlist, 4320)).toContain(120);
    const shared = normalizeExportSettings(settings, playlist);
    expect(shared).toMatchObject({
      resolution: 4320,
      frameRate: 120,
      trimStartSeconds: 0,
      trimEndSeconds: undefined
    });
    const pending = { ...source, formats: [], fpsOptions: [], playlistEntry: true };
    expect(normalizeExportSettings(shared, pending)).toEqual(shared);
  });

  it('estimates the file size for the selected frame rate with automatic resolution', () => {
    expect(estimateFileSize(source, { ...DEFAULT_EXPORT_SETTINGS, frameRate: 119.88 })).toBe(1200);
  });
});
