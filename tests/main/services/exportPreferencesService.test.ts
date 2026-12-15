import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExportPreferencesService } from '@main/services/exportPreferencesService';
import { DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { exportOptions } from '@shared/exportPreferences';

describe('ExportPreferencesService', () => {
  let directory: string;
  let file: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'cosmo-presets-'));
    file = join(directory, 'export-preferences.json');
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('persists independent manual choices and named presets without file-specific fields', async () => {
    const service = new ExportPreferencesService(file);
    expect(service.get()).toEqual({
      lastUsed: exportOptions(DEFAULT_EXPORT_SETTINGS),
      presets: []
    });
    const settings = {
      ...DEFAULT_EXPORT_SETTINGS,
      outputFormat: 'mkv' as const,
      resolution: 720,
      videoCodec: 'vp9' as const,
      audioCodec: 'opus' as const,
      frameRate: 30,
      videoBitrate: 4,
      audioBitrate: 192,
      savePath: '/downloads/private.mkv',
      trimStartSeconds: 12,
      trimEndSeconds: 50
    };
    const preset = { id: 'test', label: 'Small video', settings };
    const manual = { ...settings, videoCodec: 'av1' as const };
    await service.save({ lastUsed: manual, presets: [preset] });
    await service.dispose();
    const data = readFileSync(file, 'utf8');
    expect(data).not.toMatch(/trimStartSeconds|trimEndSeconds|savePath|private/);
    const restored = new ExportPreferencesService(file);
    expect(restored.get()).toEqual({
      lastUsed: exportOptions(manual),
      presets: [{ ...preset, settings: exportOptions(settings) }]
    });
    await restored.save({ ...restored.get(), presets: [] });
    expect(new ExportPreferencesService(file).get()).toEqual({
      lastUsed: exportOptions(manual),
      presets: []
    });
  });

  it('ignores invalid entries and recovers unsupported settings on load', () => {
    const valid = {
      id: 'one',
      label: '  Music  ',
      settings: { outputFormat: 'mp3', audioBitrate: 320 }
    };
    writeFileSync(
      file,
      JSON.stringify({
        lastUsed: { outputFormat: 'invalid', resolution: -1, frameRate: '60', audioCodec: null },
        presets: [null, {}, valid, valid, { id: 'two', label: ' ', settings: {} }]
      })
    );
    const saved = new ExportPreferencesService(file).get();
    expect(saved.lastUsed).toEqual(exportOptions(DEFAULT_EXPORT_SETTINGS));
    expect(saved.presets).toEqual([
      { id: 'one', label: 'Music', settings: exportOptions(valid.settings) }
    ]);
  });
});
