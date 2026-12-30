import { create } from 'zustand';
import {
  DEFAULT_SEARCH_SETTINGS,
  LOCAL_PAGE_SIZE,
  MAX_QUERY_LENGTH,
  MAX_RECENT_SEARCHES,
  SEARCH_PAGE_SIZE,
  getSearchProvider,
  sameSearch,
  type LocalSearchResults,
  type SearchItem,
  type SearchProvider,
  type SearchQuery,
  type SearchSettings
} from '../../../shared/search';
import { classifyInput } from './lib/searchInput';
import { useSettingsStore } from '../stores/settingsStore';

type SearchState = {
  settings: SearchSettings;
  saveFailed: boolean;
  // null displays the committed link. An empty draft can show recent searches.
  draft: string | null;
  open: boolean;
  query: string;
  online: SearchItem[];
  moreOnline: boolean;
  loading: boolean;
  error: boolean;
  local: LocalSearchResults | null;
  localQuery: string;
  localError: boolean;
  load: () => Promise<void>;
  selectProvider: (provider: SearchProvider) => void;
  toggle: (key: 'includeQueue' | 'includeHistory') => void;
  edit: (draft: string | null, provider?: SearchProvider) => void;
  focus: () => void;
  dismiss: () => void;
  submit: (recent?: SearchQuery) => void;
  remember: () => void;
  removeRecent: (recent?: SearchQuery) => void;
  more: (source: 'queue' | 'history' | 'online') => void;
  refreshLocal: () => Promise<void>;
};

export const useSearchStore = create<SearchState>((set, get) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: string | undefined;
  let localRevision = 0;
  let offset = 0;
  let queueLimit = LOCAL_PAGE_SIZE;
  let historyLimit = LOCAL_PAGE_SIZE;

  function cancel(): void {
    clearTimeout(timer);
    if (active) void window.cosmo.search.cancel(active);
    active = undefined;
    localRevision++;
  }

  function updateSettings(change: Partial<SearchSettings>): void {
    const settings = { ...get().settings, ...change };
    set({ settings });
    void window.cosmo.search
      .saveSettings(settings)
      .catch(() => ({ ok: false }))
      .then((result) => {
        if (get().settings === settings) set({ saveFailed: !result.ok });
      });
  }

  async function online(): Promise<void> {
    clearTimeout(timer);
    const { settings, query, open } = get();
    if (!open || !query || active) return;
    const requestId = crypto.randomUUID();
    active = requestId;
    set({ loading: true, error: false });
    try {
      const response = await window.cosmo.search.online({
        requestId,
        provider: getSearchProvider(settings),
        query,
        offset
      });
      if (requestId !== active) return;
      if (!response.ok) {
        set({ error: response.error.code !== 'CANCELLED' });
        return;
      }
      const previous = get().online;
      const ids = new Set(previous.map((item) => item.id));
      offset += SEARCH_PAGE_SIZE;
      set({
        online: [...previous, ...response.data.items.filter((item) => !ids.has(item.id))],
        moreOnline: response.data.hasMore
      });
      void get().refreshLocal();
    } catch {
      if (requestId === active) set({ error: true });
    } finally {
      if (requestId === active) {
        active = undefined;
        set({ loading: false });
      }
    }
  }

  function start(draft: string | null, immediate: boolean): void {
    cancel();
    offset = 0;
    queueLimit = historyLimit = LOCAL_PAGE_SIZE;
    const text = draft?.trim() ?? '';
    const eligible =
      (immediate || Array.from(text).length >= 3) &&
      text.length <= MAX_QUERY_LENGTH &&
      classifyInput(text) === 'query';
    set({
      draft,
      open: draft !== null,
      query: eligible ? text : '',
      online: [],
      moreOnline: false,
      loading: eligible,
      error: false,
      // Keep matching sections mounted until the next local lookup can replace them.
      local: eligible && get().open ? get().local : null,
      localError: false
    });
    if (!eligible) return;
    void get().refreshLocal();
    if (immediate) void online();
    else timer = setTimeout(online, 600);
  }

  return {
    settings: DEFAULT_SEARCH_SETTINGS,
    saveFailed: false,
    draft: null,
    open: false,
    query: '',
    online: [],
    moreOnline: false,
    loading: false,
    error: false,
    local: null,
    localQuery: '',
    localError: false,

    load: async () => {
      const response = await window.cosmo.search.getSettings().catch(() => null);
      if (response?.ok && get().settings === DEFAULT_SEARCH_SETTINGS)
        set({ settings: response.data });
    },

    edit: (draft, provider) => {
      if (provider && get().settings.provider !== provider) updateSettings({ provider });
      start(draft, false);
    },

    selectProvider: (provider) => {
      if (get().settings.provider === provider) return;
      updateSettings({ provider });
      if (get().draft !== null) start(get().draft, false);
    },

    toggle: (key) => {
      updateSettings({ [key]: !get().settings[key] });
      void get().refreshLocal();
    },

    focus: () => {
      if (get().open) return;
      set({ open: true });
      if (!get().query) return;
      void get().refreshLocal();
      if (offset === 0 && !get().error) {
        set({ loading: true });
        timer = setTimeout(online, 600);
      }
    },

    dismiss: () => {
      cancel();
      set({ open: false, loading: false });
    },

    submit: (recent) => {
      const query = recent?.query ?? get().draft?.trim();
      if (!query || query.length > MAX_QUERY_LENGTH || classifyInput(query) !== 'query') return;
      if (recent && recent.provider !== get().settings.provider) {
        updateSettings({ provider: recent.provider });
        start(query, true);
      } else if (get().query !== query) {
        start(query, true);
      } else {
        get().focus();
        if (!offset || get().error) void online();
      }
      get().remember();
    },

    remember: () => {
      const { query, settings } = get();
      const preferences = useSettingsStore.getState().settings;
      if (!query || preferences?.rememberRecentSearches === false) return;
      const next = { query, provider: getSearchProvider(settings) };
      const others = settings.recent.filter((item) => !sameSearch(item, next));
      updateSettings({
        recent: [next, ...others].slice(0, preferences?.maxRecentSearches ?? MAX_RECENT_SEARCHES)
      });
    },

    removeRecent: (recent) => {
      updateSettings({
        recent: recent ? get().settings.recent.filter((item) => !sameSearch(item, recent)) : []
      });
    },

    more: (source) => {
      if (source === 'online') {
        void online();
        return;
      }
      if (source === 'queue') queueLimit += LOCAL_PAGE_SIZE;
      else historyLimit += LOCAL_PAGE_SIZE;
      void get().refreshLocal();
    },

    refreshLocal: async () => {
      const { open, query, settings, online } = get();
      if (!query) return;
      if (!open) {
        // History or Queue changed while dismissed. Avoid flashing stale matches on reopen.
        if (get().local) set({ local: null, localQuery: '' });
        return;
      }
      const revision = ++localRevision;
      try {
        const result = await window.cosmo.search.local({
          query,
          queueLimit: settings.includeQueue ? queueLimit : 0,
          historyLimit: settings.includeHistory ? historyLimit : 0,
          urls: online.map((item) => item.url)
        });
        if (revision === localRevision) {
          set({ local: result.ok ? result.data : null, localQuery: query, localError: !result.ok });
        }
      } catch {
        if (revision === localRevision) set({ local: null, localError: true });
      }
    }
  };
});
