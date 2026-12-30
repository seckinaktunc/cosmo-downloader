import { useEffect, useLayoutEffect } from 'react';
import { useUpdateStore } from '../stores/updateStore';
import { DEFAULT_SEARCH_SETTINGS } from '@shared/search';
import { useSettingsStore } from '../stores/settingsStore';
import { useSearchStore } from '@renderer/stores/searchStore';

export function usePreferences(): void {
  const settings = useSettingsStore((state) => state.settings);
  const motion = settings?.reduceMotion ?? 'system';
  const transparency = settings?.windowTransparency ?? 15;
  const ambient = settings?.ambientLightIntensity ?? 35;
  const platform = settings?.defaultSearchPlatform;
  const limit = settings?.maxRecentSearches;
  const automaticUpdates = settings?.automaticUpdates;
  useEffect(() => {
    if (automaticUpdates) void useUpdateStore.getState().checkEngine('automatic');
  }, [automaticUpdates]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--window-opacity', `${100 - transparency}%`);
    root.style.setProperty('--ambient-opacity', String(ambient / 100));
    return () => {
      root.style.removeProperty('--window-opacity');
      root.style.removeProperty('--ambient-opacity');
    };
  }, [transparency, ambient]);

  useLayoutEffect(() => {
    const os = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = (): void => {
      document.documentElement.toggleAttribute(
        'data-reduce-motion',
        motion === 'on' || (motion === 'system' && os.matches)
      );
    };
    sync();
    os.addEventListener('change', sync);
    return () => {
      os.removeEventListener('change', sync);
      document.documentElement.removeAttribute('data-reduce-motion');
    };
  }, [motion]);

  useLayoutEffect(() => {
    // Initial loading already resolves the preferred provider in the main process.
    const search = useSearchStore.getState();
    if (search.settings !== DEFAULT_SEARCH_SETTINGS && platform && platform !== 'last')
      search.selectProvider(platform);
  }, [platform]);
  useLayoutEffect(() => {
    if (limit === undefined) return;
    const state = useSearchStore.getState();
    if (state.settings.recent.length > limit)
      useSearchStore.setState({
        settings: { ...state.settings, recent: state.settings.recent.slice(0, limit) }
      });
  }, [limit]);
}
