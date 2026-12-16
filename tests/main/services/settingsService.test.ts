import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '@shared/defaults';
import { mergeSettings, SettingsService } from '@main/services/settingsService';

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

describe('mergeSettings', () => {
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

  it('ignores legacy always-ask and removed section keys', () => {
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
        general: false,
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
  it('flushes updates immediately so the next service instance sees them', async () => {
    const filePath = createTempSettingsPath();
    const service = new SettingsService(filePath);

    await service.update({ lastMediaTab: 'queue', ambientLightEnabled: false });
    await service.update({ alwaysOnTop: true, compactMode: true, interfaceLanguage: 'tr_TR' });

    const reloaded = new SettingsService(filePath);
    expect(reloaded.get()).toMatchObject({
      alwaysOnTop: true,
      ambientLightEnabled: false,
      lastMediaTab: 'queue',
      compactMode: true,
      interfaceLanguage: 'tr_TR'
    });

    await Promise.all([service.dispose(), reloaded.dispose()]);
  });
});
