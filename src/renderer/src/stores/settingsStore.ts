import { create } from 'zustand';
import type {
  AppEnvironment,
  AppSettings,
  CookieBrowserOption,
  OutputFormat,
  SettingsUpdate,
  VideoCacheSummary
} from '../../../shared/types';
import { changeInterfaceLanguage } from '../i18n';
import { downloadDirectory } from '../../../shared/fileNaming';
import { useUiStore } from './uiStore';

type SettingsState = {
  settings: AppSettings | null;
  environment: AppEnvironment | null;
  cookieBrowsers: CookieBrowserOption[];
  restartRequired: boolean;
  initialHardwareAcceleration: boolean | null;
  cacheSummary: VideoCacheSummary | null;
  cacheRevision: number;
  isLoading: boolean;
  error?: string;
  load: () => Promise<void>;
  resetPreferences: () => Promise<boolean>;
  update: (update: SettingsUpdate) => Promise<void>;
  refreshCacheSummary: () => Promise<void>;
  clearCache: () => Promise<void>;
  chooseOutputPath: (request: {
    title: string;
    outputFormat: OutputFormat;
    directoryOnly?: boolean;
    currentPath?: string;
  }) => Promise<string | null>;
};

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: null,
  environment: null,
  cookieBrowsers: [{ id: 'none', label: 'None', exists: true }],
  restartRequired: false,
  initialHardwareAcceleration: null,
  cacheSummary: null,
  cacheRevision: 0,
  isLoading: false,

  load: async () => {
    set({ isLoading: true, error: undefined });
    const [settingsResult, browsersResult, environmentResult, cacheSummaryResult] =
      await Promise.all([
        window.cosmo.settings.get(),
        window.cosmo.system.detectCookieBrowsers(),
        window.cosmo.app.getEnvironment(),
        window.cosmo.video.getCacheSummary()
      ]);

    if (settingsResult.ok) {
      await changeInterfaceLanguage(settingsResult.data.interfaceLanguage);
    }

    set({
      isLoading: false,
      settings: settingsResult.ok ? settingsResult.data : null,
      initialHardwareAcceleration: settingsResult.ok
        ? settingsResult.data.hardwareAcceleration
        : null,
      restartRequired: false,
      cookieBrowsers: browsersResult.ok
        ? browsersResult.data
        : [{ id: 'none', label: 'None', exists: true }],
      environment: environmentResult.ok ? environmentResult.data : null,
      cacheSummary: cacheSummaryResult.ok ? cacheSummaryResult.data : null,
      error: !settingsResult.ok ? settingsResult.error.message : undefined
    });
  },

  resetPreferences: async () => {
    set({ error: undefined });
    const result = await window.cosmo.settings.reset();
    if (!result.ok) {
      const [current, library] = await Promise.all([
        window.cosmo.settings.get(),
        window.cosmo.settings.getExportPreferences()
      ]);
      if (library.ok)
        useUiStore.setState({ exportPreferences: library.data, exportPreferencesError: false });
      if (current.ok) {
        const settings = current.data;
        set({
          settings,
          restartRequired: get().initialHardwareAcceleration !== settings.hardwareAcceleration
        });
        await changeInterfaceLanguage(settings.interfaceLanguage);
      }
      set({ error: result.error.message });
      return false;
    }
    const { settings, exportPreferences } = result.data;
    useUiStore.setState({ exportPreferences, exportPreferencesError: false });
    set({
      settings,
      error: undefined,
      restartRequired: get().initialHardwareAcceleration !== settings.hardwareAcceleration
    });
    await changeInterfaceLanguage(settings.interfaceLanguage);
    await get().refreshCacheSummary();
    return true;
  },

  update: async (update) => {
    set({ error: undefined });
    const result = await window.cosmo.settings.update(update);
    if (!result.ok) {
      set({ error: result.error.message });
      return;
    }

    const initialHardwareAcceleration = get().initialHardwareAcceleration;
    set({
      settings: result.data,
      restartRequired:
        initialHardwareAcceleration != null &&
        result.data.hardwareAcceleration !== initialHardwareAcceleration
    });
    if (update.interfaceLanguage != null)
      await changeInterfaceLanguage(result.data.interfaceLanguage);
    if (update.cacheLimitMb != null) await get().refreshCacheSummary();
  },

  refreshCacheSummary: async () => {
    const revision = get().cacheRevision;
    const result = await window.cosmo.video.getCacheSummary();
    if (revision !== get().cacheRevision) return;
    if (!result.ok) {
      set({ error: result.error.message });
      return;
    }

    const previous = get().cacheSummary;
    if (
      previous?.sizeBytes !== result.data.sizeBytes ||
      previous.hasClearableEntries !== result.data.hasClearableEntries
    ) {
      set({ cacheSummary: result.data });
    }
  },

  clearCache: async () => {
    set({ error: undefined });
    const result = await window.cosmo.video.clearCache();
    if (!result.ok) {
      set({ error: result.error.message });
      return;
    }

    set((state) => ({
      cacheSummary: result.data,
      cacheRevision: state.cacheRevision + 1
    }));
  },

  chooseOutputPath: async ({ title, outputFormat, currentPath, directoryOnly }) => {
    const settings = get().settings;
    const result = await window.cosmo.settings.chooseOutputPath({
      title,
      outputFormat,
      currentPath,
      ...(directoryOnly && { directoryOnly }),
      defaultDirectory: settings ? downloadDirectory(settings) : undefined
    });

    if (!result.ok || !result.data) {
      if (result.ok) {
        return null;
      }

      set({ error: result.error.message });
      return null;
    }

    if (settings?.rememberLastDownloadLocation !== false)
      await get().update({ lastDownloadDirectory: result.data.directory });
    return result.data.filePath;
  }
}));
