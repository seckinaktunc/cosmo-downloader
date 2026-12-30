import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { exportOptions } from '@shared/exportPreferences';
import {
  createResetPreferences,
  mergeSettings,
  SettingsService
} from '@main/services/settingsService';

const tempDirs: string[] = [];

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'downloads' ? '/downloads' : '')
  }
}));

function createTempSettingsPath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'cosmo-settings-'));
  tempDirs.push(directory);
  return join(directory, 'settings.json');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

it('resets preferences and last-used options while retaining custom presets and window state', () => {
  const current = {
    ...createDefaultSettings('/downloads'),
    lastDownloadDirectory: '/recent',
    historyLimitItems: 1000,
    historyRetentionDays: 90 as const,
    logRetentionDays: 0 as const,
    clipboardPrefetchEnabled: true,
    lastAutomaticUpdateCheckAt: '2026-01-01T00:00:00Z',
    lastNotifiedAppVersion: '1.0.0',
    lastMediaTab: 'queue' as const,
    compactMode: true,
    alwaysOnTop: true,
    defaultExportPreset: 'favorite',
    interfaceLanguage: 'tr_TR'
  };
  const lastUsed = exportOptions({ outputFormat: 'mkv', resolution: 1440 });
  const presets = [{ id: 'favorite', label: 'Favorite', settings: lastUsed }];
  expect(createResetPreferences(current, { lastUsed, presets })).toEqual({
    settings: {
      ...createDefaultSettings('/downloads'),
      lastAutomaticUpdateCheckAt: current.lastAutomaticUpdateCheckAt,
      lastNotifiedAppVersion: current.lastNotifiedAppVersion,
      historyLimitItems: 1000,
      historyRetentionDays: 90,
      logRetentionDays: 0,
      clipboardPrefetchEnabled: false,
      lastMediaTab: 'queue',
      compactMode: true,
      alwaysOnTop: true
    },
    exportPreferences: { lastUsed: exportOptions(DEFAULT_EXPORT_SETTINGS), presets }
  });
  expect(current.lastDownloadDirectory).toBe('/recent');
  expect(lastUsed.outputFormat).toBe('mkv');
});

describe('mergeSettings', () => {
  it('defaults network prefetch off and retains explicit choices', () => {
    const defaults = createDefaultSettings('/downloads');
    expect(defaults.clipboardPrefetchEnabled).toBe(false);
    expect(
      mergeSettings(defaults, { clipboardPrefetchEnabled: true }).clipboardPrefetchEnabled
    ).toBe(true);
  });
  it('normalizes current controls while preserving valid preferences', () => {
    const defaults = createDefaultSettings('/downloads');
    const merged = mergeSettings(defaults, {
      ambientLightIntensity: 125,
      windowTransparency: -4,
      reduceMotion: 'sometimes',
      fileNameTemplate: '  {uploader} - {title}  ',
      speedLimitMbps: 1.16,
      simultaneousDownloads: 200,
      retryFailedDownloads: -4,
      autoPasteLinks: 'false',
      notifyWhen: { completed: false, failed: 0 },
      defaultSearchPlatform: 'soundcloud',
      maxRecentSearches: 0,
      historyRetentionDays: 14,
      gpuVideoEncoding: 'unknown',
      preferredVideoCodec: 'av1',
      logRetentionDays: 30,
      cookiesBrowser: 'unknown',
      interfaceLanguage: 'unavailable'
    });
    expect(merged).toEqual({
      ...defaults,
      ambientLightIntensity: 100,
      windowTransparency: 0,
      fileNameTemplate: '{uploader} - {title}',
      speedLimitMbps: 1.2,
      simultaneousDownloads: 5,
      retryFailedDownloads: 0,
      notifyWhen: { ...defaults.notifyWhen, completed: false },
      defaultSearchPlatform: 'soundcloud',
      maxRecentSearches: 1,
      preferredVideoCodec: 'av1',
      logRetentionDays: 30
    });
  });

  it('keeps defaults when saved settings are invalid', () => {
    const defaults = createDefaultSettings('/downloads');
    expect(mergeSettings(defaults, null)).toEqual(defaults);
  });

  it('merges valid persisted values and fills missing fields', () => {
    const defaults = createDefaultSettings('/downloads');
    expect(
      mergeSettings(defaults, {
        hardwareAcceleration: false,
        createFolderPerDownload: true,
        alwaysOnTop: true,
        defaultDownloadLocation: '/custom'
      })
    ).toEqual({
      ...defaults,
      hardwareAcceleration: false,
      createFolderPerDownload: true,
      alwaysOnTop: true,
      defaultDownloadLocation: '/custom'
    });
  });

  it('defaults create folder per download to off for legacy settings', () => {
    const defaults = createDefaultSettings('/downloads');

    expect(mergeSettings(defaults, {}).createFolderPerDownload).toBe(false);
  });

  it('defaults compact mode to off and rejects invalid persisted values', () => {
    const defaults = createDefaultSettings('/downloads');
    expect(mergeSettings(defaults, {}).compactMode).toBe(false);
    expect(mergeSettings(defaults, { compactMode: 'true' }).compactMode).toBe(false);
    expect(mergeSettings(defaults, { compactMode: true }).compactMode).toBe(true);
  });

  it('uses dark for new profiles, older settings and unrecognized themes', () => {
    const defaults = createDefaultSettings('/downloads');
    expect(defaults.theme).toBe('dark');
    expect(mergeSettings(defaults, {}).theme).toBe('dark');
    expect(mergeSettings(defaults, { theme: 'auto' }).theme).toBe('dark');
  });

  it('enables ambient light by default and respects a saved opt-out', () => {
    const defaults = createDefaultSettings('/downloads');
    expect(defaults.ambientLightEnabled).toBe(true);
    expect(mergeSettings(defaults, {}).ambientLightEnabled).toBe(true);
    expect(mergeSettings(defaults, { ambientLightEnabled: 'false' }).ambientLightEnabled).toBe(
      true
    );
    expect(mergeSettings(defaults, { ambientLightEnabled: false }).ambientLightEnabled).toBe(false);
  });

  it('opens History for new profiles and ignores unknown media tabs', () => {
    const defaults = createDefaultSettings('/downloads');

    expect(mergeSettings(defaults, {}).lastMediaTab).toBe('history');
    expect(mergeSettings(defaults, { lastMediaTab: 'metadata' }).lastMediaTab).toBe('history');
    expect(mergeSettings(defaults, { lastMediaTab: 'queue' }).lastMediaTab).toBe('queue');
  });

  it('keeps the expanded state of recognized sections and ignores obsolete keys', () => {
    const defaults = createDefaultSettings('/downloads');

    expect(
      mergeSettings(defaults, {
        alwaysAskDownloadLocation: true,
        preferencesSectionsExpanded: {
          general: false,
          downloads: false,
          metadata: false,
          updates: false
        }
      })
    ).toEqual({
      ...defaults,
      preferencesSectionsExpanded: {
        ...defaults.preferencesSectionsExpanded,
        general: false,
        downloads: false,
        updates: false,
        metadata: false
      }
    });
  });

  it('defaults cacheLimitMb to 50 for legacy settings', () => {
    const defaults = createDefaultSettings('/downloads');

    expect(mergeSettings(defaults, {}).cacheLimitMb).toBe(50);
  });

  it('defaults historyLimitItems to 500 for legacy settings', () => {
    const defaults = createDefaultSettings('/downloads');

    expect(mergeSettings(defaults, {}).historyLimitItems).toBe(500);
  });

  it('enables all history categories by default and only accepts saved booleans', () => {
    const defaults = createDefaultSettings('/downloads');
    const all = { downloaded: true, fetched: true, failed: true, cancelled: true };
    expect(mergeSettings(defaults, {}).historyVisibility).toEqual(all);
    expect(
      mergeSettings(defaults, {
        historyVisibility: { fetched: false, failed: 0, downloaded: 'false', other: true }
      }).historyVisibility
    ).toEqual({ ...all, fetched: false });
  });

  it('rounds and clamps cacheLimitMb into the supported range', () => {
    const defaults = createDefaultSettings('/downloads');

    expect(mergeSettings(defaults, { cacheLimitMb: 24.6 }).cacheLimitMb).toBe(25);
    expect(mergeSettings(defaults, { cacheLimitMb: 0 }).cacheLimitMb).toBe(1);
    expect(mergeSettings(defaults, { cacheLimitMb: 900 }).cacheLimitMb).toBe(500);
  });

  it('rounds and clamps historyLimitItems into the supported range', () => {
    const defaults = createDefaultSettings('/downloads');

    expect(mergeSettings(defaults, { historyLimitItems: 249.6 }).historyLimitItems).toBe(250);
    expect(mergeSettings(defaults, { historyLimitItems: 0 }).historyLimitItems).toBe(1);
    expect(mergeSettings(defaults, { historyLimitItems: 9000 }).historyLimitItems).toBe(5000);
  });

  it('merges the last automatic update check timestamp', () => {
    const defaults = createDefaultSettings('/downloads');
    const timestamp = '2026-04-19T10:00:00.000Z';

    expect(mergeSettings(defaults, { lastAutomaticUpdateCheckAt: timestamp })).toEqual({
      ...defaults,
      lastAutomaticUpdateCheckAt: timestamp
    });
  });

  it('merges the last notified app version', () => {
    const defaults = createDefaultSettings('/downloads');

    expect(mergeSettings(defaults, { lastNotifiedAppVersion: '1.0.8' })).toEqual({
      ...defaults,
      lastNotifiedAppVersion: '1.0.8'
    });
  });

  it('keeps lastNotifiedAppVersion undefined for legacy settings', () => {
    const defaults = createDefaultSettings('/downloads');

    expect(mergeSettings(defaults, {}).lastNotifiedAppVersion).toBeUndefined();
  });
});

describe('SettingsService persistence', () => {
  it.each(['light', 'dark', 'system'] as const)(
    'retains the %s theme after unrelated updates and a restart',
    async (theme) => {
      const filePath = createTempSettingsPath();
      const service = new SettingsService(filePath);
      await service.update({ theme });
      await service.update({ alwaysOnTop: true });
      await service.dispose();

      const reloaded = new SettingsService(filePath);
      expect(reloaded.get()).toMatchObject({ theme, alwaysOnTop: true });
      await reloaded.dispose();
    }
  );

  it('flushes updates immediately so the next service instance sees them', async () => {
    const filePath = createTempSettingsPath();
    const service = new SettingsService(filePath);

    const historyVisibility = { downloaded: true, fetched: false, failed: true, cancelled: false };
    await service.update({ lastMediaTab: 'queue', ambientLightEnabled: false, historyVisibility });
    await service.update({ alwaysOnTop: true, compactMode: true, interfaceLanguage: 'tr_TR' });

    const reloaded = new SettingsService(filePath);
    expect(reloaded.get()).toMatchObject({
      historyVisibility,
      alwaysOnTop: true,
      ambientLightEnabled: false,
      lastMediaTab: 'queue',
      compactMode: true,
      interfaceLanguage: 'tr_TR'
    });

    await Promise.all([service.dispose(), reloaded.dispose()]);
  });
});
