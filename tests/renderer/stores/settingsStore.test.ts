import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AppEnvironment,
  AppSettings,
  CookieBrowserOption,
  IpcResult,
  ResetPreferencesResult,
  VideoCacheSummary
} from '@shared/types';
import i18next from '@renderer/i18n';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUiStore } from '@renderer/stores/uiStore';
import { exportOptions } from '@shared/exportPreferences';

const baseSettings: AppSettings = {
  hardwareAcceleration: true,
  automaticUpdates: true,
  createFolderPerDownload: false,
  defaultDownloadLocation: '/downloads',
  lastDownloadDirectory: '/downloads',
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

const environment: AppEnvironment = {
  name: 'Cosmo Downloader',
  platform: 'win32',
  isPackaged: false,
  version: '1.0.0',
  hardwareAccelerationAvailable: true
};

const browsers: CookieBrowserOption[] = [{ id: 'none', label: 'None', exists: true }];
const cacheSummary: VideoCacheSummary = {
  sizeBytes: 0,
  hasClearableEntries: false
};

function ok<T>(data: T): IpcResult<T> {
  return { ok: true, data };
}

function fail<T>(message: string): IpcResult<T> {
  return { ok: false, error: { code: 'UNKNOWN', message } };
}

function installCosmoMock(initialSettings = baseSettings): {
  currentSettings: AppSettings;
  updateMock: ReturnType<typeof vi.fn>;
} {
  const state = { currentSettings: initialSettings };
  const updateMock = vi.fn(async (update: Partial<AppSettings>) => {
    state.currentSettings = { ...state.currentSettings, ...update };
    return ok(state.currentSettings);
  });

  vi.stubGlobal('window', {
    cosmo: {
      settings: {
        get: vi.fn(async () => ok(state.currentSettings)),
        getExportPreferences: vi.fn(async () => ok({ lastUsed: exportOptions(null), presets: [] })),
        update: updateMock,
        chooseOutputPath: vi.fn()
      },
      system: {
        detectCookieBrowsers: vi.fn(async () => ok(browsers))
      },
      app: {
        getEnvironment: vi.fn(async () => ok(environment))
      },
      video: {
        getCacheSummary: vi.fn(async () => ok(cacheSummary)),
        clearCache: vi.fn(async () => ok(cacheSummary))
      }
    }
  });

  return {
    get currentSettings() {
      return state.currentSettings;
    },
    updateMock
  };
}

beforeEach(async () => {
  vi.unstubAllGlobals();
  await i18next.changeLanguage('en_US');
  useSettingsStore.setState({
    settings: null,
    environment: null,
    cookieBrowsers: [{ id: 'none', label: 'None', exists: true }],
    restartRequired: false,
    initialHardwareAcceleration: null,
    cacheSummary: null,
    isLoading: false,
    error: undefined
  });
});

describe('cache invalidation', () => {
  it('drops a summary requested before clearing the cache and invalidates previews', async () => {
    installCosmoMock();
    const revision = useSettingsStore.getState().cacheRevision;
    let complete!: () => void;
    const delayed = new Promise<void>((resolve) => {
      complete = resolve;
    });
    vi.mocked(window.cosmo.video.getCacheSummary).mockImplementationOnce(async () => {
      await delayed;
      return ok({ sizeBytes: 512, hasClearableEntries: true });
    });
    const refreshing = useSettingsStore.getState().refreshCacheSummary();
    await useSettingsStore.getState().clearCache();
    complete();
    await refreshing;
    expect(useSettingsStore.getState().cacheRevision).toBe(revision + 1);
    expect(useSettingsStore.getState().cacheSummary).toEqual(cacheSummary);
  });

  it('does not notify subscribers repeatedly for an unchanged cache summary', async () => {
    installCosmoMock();
    await useSettingsStore.getState().refreshCacheSummary();
    const changed = vi.fn();
    const unsubscribe = useSettingsStore.subscribe(changed);
    await useSettingsStore.getState().refreshCacheSummary();
    unsubscribe();
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('useSettingsStore reset', () => {
  it('applies the saved settings and preset library together after reset', async () => {
    installCosmoMock({ ...baseSettings, hardwareAcceleration: false, interfaceLanguage: 'tr_TR' });
    await useSettingsStore.getState().load();
    const exportPreferences = {
      lastUsed: exportOptions(null),
      presets: [{ id: 'small', label: 'Small', settings: exportOptions({ resolution: 720 }) }]
    };
    window.cosmo.settings.reset = vi.fn(async () =>
      ok({ settings: baseSettings, exportPreferences })
    );
    const before = useUiStore.getState();
    try {
      expect(await useSettingsStore.getState().resetPreferences()).toBe(true);
      expect(i18next.language).toBe('en_US');
      expect(useSettingsStore.getState().restartRequired).toBe(true);
      expect(useUiStore.getState().exportPreferences).toEqual(exportPreferences);
    } finally {
      useUiStore.setState(before, true);
    }
  });

  it('leaves current preferences in place if reset fails', async () => {
    installCosmoMock({ ...baseSettings, interfaceLanguage: 'tr_TR' });
    await useSettingsStore.getState().load();
    window.cosmo.settings.reset = vi.fn(async () =>
      fail<ResetPreferencesResult>('Unable to reset preferences.')
    );
    const actual = {
      ...baseSettings,
      interfaceLanguage: 'tr_TR',
      recordHistory: false,
      theme: 'light' as const
    };
    const library = { lastUsed: exportOptions({ outputFormat: 'mp3' }), presets: [] };
    window.cosmo.settings.get = vi.fn(async () => ok(actual));
    window.cosmo.settings.getExportPreferences = vi.fn(async () => ok(library));
    expect(await useSettingsStore.getState().resetPreferences()).toBe(false);
    expect(useSettingsStore.getState().settings).toEqual(actual);
    expect(useUiStore.getState().exportPreferences).toEqual(library);
    expect(useSettingsStore.getState().error).toBe('Unable to reset preferences.');
    expect(i18next.language).toBe('tr_TR');
  });
});

describe('useSettingsStore interface language', () => {
  it('applies a saved Turkish language on load', async () => {
    installCosmoMock({ ...baseSettings, interfaceLanguage: 'tr_TR' });

    await useSettingsStore.getState().load();

    expect(i18next.language).toBe('tr_TR');
    expect(i18next.t('preferences.title')).toBe('Tercihler');
  });

  it('applies a saved Simplified Chinese language on load', async () => {
    installCosmoMock({ ...baseSettings, interfaceLanguage: 'zh_CN' });

    await useSettingsStore.getState().load();

    expect(i18next.language).toBe('zh_CN');
    expect(i18next.t('preferences.title')).toBe('偏好设置');
  });

  it('persists and applies language updates immediately', async () => {
    const { updateMock } = installCosmoMock();
    await useSettingsStore.getState().load();

    await useSettingsStore.getState().update({ interfaceLanguage: 'zh_CN' });

    expect(updateMock).toHaveBeenCalledWith({ interfaceLanguage: 'zh_CN' });
    expect(useSettingsStore.getState().settings?.interfaceLanguage).toBe('zh_CN');
    expect(i18next.language).toBe('zh_CN');
    expect(i18next.t('preferences.title')).toBe('偏好设置');
  });
});

describe('useSettingsStore restart warning', () => {
  it('loads the startup hardware acceleration baseline without warning', async () => {
    installCosmoMock();

    await useSettingsStore.getState().load();

    expect(useSettingsStore.getState().initialHardwareAcceleration).toBe(true);
    expect(useSettingsStore.getState().restartRequired).toBe(false);
  });

  it('sets restart required when hardware acceleration differs from startup value', async () => {
    installCosmoMock();
    await useSettingsStore.getState().load();

    await useSettingsStore.getState().update({ hardwareAcceleration: false });

    expect(useSettingsStore.getState().settings?.hardwareAcceleration).toBe(false);
    expect(useSettingsStore.getState().restartRequired).toBe(true);
  });

  it('clears restart required when hardware acceleration returns to startup value', async () => {
    installCosmoMock();
    await useSettingsStore.getState().load();

    await useSettingsStore.getState().update({ hardwareAcceleration: false });
    await useSettingsStore.getState().update({ hardwareAcceleration: true });

    expect(useSettingsStore.getState().settings?.hardwareAcceleration).toBe(true);
    expect(useSettingsStore.getState().restartRequired).toBe(false);
  });

  it('keeps the warning derived from current saved settings after unrelated updates', async () => {
    installCosmoMock();
    await useSettingsStore.getState().load();

    await useSettingsStore.getState().update({ hardwareAcceleration: false });
    await useSettingsStore.getState().update({ automaticUpdates: false });

    expect(useSettingsStore.getState().restartRequired).toBe(true);
  });

  it('does not change restart warning after failed settings updates', async () => {
    const { updateMock } = installCosmoMock();
    await useSettingsStore.getState().load();
    updateMock.mockResolvedValueOnce(fail('Unable to save settings'));

    await useSettingsStore.getState().update({ hardwareAcceleration: false });

    expect(useSettingsStore.getState().settings?.hardwareAcceleration).toBe(true);
    expect(useSettingsStore.getState().restartRequired).toBe(false);
    expect(useSettingsStore.getState().error).toBe('Unable to save settings');
  });

  it('refreshes the merged cache summary after cache limit updates', async () => {
    const summaryMock = vi.fn(async () =>
      ok<VideoCacheSummary>({ sizeBytes: 1024, hasClearableEntries: true })
    );
    const { updateMock } = installCosmoMock();
    vi.stubGlobal('window', {
      cosmo: {
        settings: {
          get: vi.fn(async () => ok(baseSettings)),
          update: updateMock,
          chooseOutputPath: vi.fn()
        },
        system: {
          detectCookieBrowsers: vi.fn(async () => ok(browsers))
        },
        app: {
          getEnvironment: vi.fn(async () => ok(environment))
        },
        video: {
          getCacheSummary: summaryMock,
          clearCache: vi.fn(async () => ok(cacheSummary))
        }
      }
    });

    await useSettingsStore.getState().load();
    await useSettingsStore.getState().update({ cacheLimitMb: 25 });

    expect(summaryMock).toHaveBeenCalledTimes(2);
    expect(useSettingsStore.getState().settings?.cacheLimitMb).toBe(25);
    expect(useSettingsStore.getState().cacheSummary).toEqual({
      sizeBytes: 1024,
      hasClearableEntries: true
    });
  });
});
