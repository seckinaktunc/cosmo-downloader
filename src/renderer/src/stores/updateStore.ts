import { create } from 'zustand';
import type { EngineUpdateAction, EngineUpdateState } from '../../../shared/engineUpdate';
import type { UpdateState } from '../../../shared/types';

type UpdateStoreState = {
  state: UpdateState;
  engine?: EngineUpdateState;
  engineAction?: 'checking' | 'installing';
  updatingAll: boolean;
  isSubscribed: boolean;
  dismissedAvailableVersion?: string;
  dismissedDownloadedVersion?: string;
  load: () => Promise<void>;
  subscribe: () => void;
  checkNow: () => Promise<void>;
  checkAll: () => Promise<void>;
  updateAll: (isPackaged: boolean) => Promise<void>;
  checkEngine: (action?: EngineUpdateAction) => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  dismissAvailable: () => void;
  dismissDownloaded: () => void;
};

const initialState: UpdateState = { status: 'idle' };

function versionKey(state: UpdateState): string | undefined {
  return state.updateInfo?.version;
}

function updateInProgress({ state, engineAction, updatingAll }: UpdateStoreState): boolean {
  return (
    updatingAll || !!engineAction || state.status === 'checking' || state.status === 'downloading'
  );
}

export const useUpdateStore = create<UpdateStoreState>((set, get) => ({
  state: initialState,
  isSubscribed: false,
  updatingAll: false,

  load: async () => {
    const result = await window.cosmo.updates.getState();
    if (result.ok) {
      set({ state: result.data });
    } else {
      set({ state: { status: 'error', error: result.error.message } });
    }
  },

  subscribe: () => {
    if (get().isSubscribed) {
      return;
    }

    window.cosmo.updates.onState((state) => set({ state }));
    set({ isSubscribed: true });
  },

  checkNow: async () => {
    try {
      const result = await window.cosmo.updates.checkNow();
      if (result.ok) {
        set({
          state: result.data,
          dismissedAvailableVersion: undefined,
          dismissedDownloadedVersion: undefined
        });
        return;
      }
      set({ state: { ...get().state, status: 'error', error: result.error.message } });
    } catch (error) {
      set({
        state: { status: 'error', error: error instanceof Error ? error.message : String(error) }
      });
    }
  },

  checkAll: async () => {
    if (updateInProgress(get())) return;
    const { state, checkNow, checkEngine } = get();
    // Preserve the pending installer until the user chooses to restart.
    await Promise.all([state.status === 'downloaded' ? undefined : checkNow(), checkEngine()]);
  },

  updateAll: async (isPackaged) => {
    if (updateInProgress(get())) return;
    const { state, engine, download, checkEngine } = get();
    const appAvailable = isPackaged && state.status === 'available';
    const engineAvailable = engine?.status === 'available';
    if (!appAvailable && !engineAvailable) return;
    set({ updatingAll: true });
    try {
      // Deno and FFmpeg are bundled with the app. Restart remains a separate user action.
      await Promise.all([
        appAvailable ? download() : undefined,
        engineAvailable ? checkEngine('install') : undefined
      ]);
    } finally {
      set({ updatingAll: false });
    }
  },

  checkEngine: async (action = 'check') => {
    if (get().engineAction) return;
    const install = action === 'install';
    const components = get().engine?.components;
    set({ engineAction: install ? 'installing' : 'checking' });
    try {
      const result = await window.cosmo.updates.checkEngine(action);
      if (!result.ok) throw new Error(result.error.message);
      const engine =
        install && !result.data.components && components
          ? { ...result.data, components }
          : result.data;
      set({ engine, engineAction: undefined });
    } catch (error) {
      set({
        engine: {
          status: 'error',
          currentVersion: get().engine?.currentVersion ?? '',
          components: install ? components : undefined,
          error: error instanceof Error ? error.message : String(error)
        },
        engineAction: undefined
      });
    }
  },

  download: async () => {
    try {
      const result = await window.cosmo.updates.download();
      if (result.ok) {
        set({ state: result.data, dismissedAvailableVersion: undefined });
        return;
      }
      set({ state: { ...get().state, error: result.error.message } });
    } catch (error) {
      set({
        state: {
          ...get().state,
          status: 'error',
          error: error instanceof Error ? error.message : String(error)
        }
      });
    }
  },

  install: async () => {
    const result = await window.cosmo.updates.install();
    if (result.ok) {
      set({ state: result.data });
      return;
    }

    set({ state: { ...get().state, error: result.error.message } });
  },

  dismissAvailable: () =>
    set((store) => ({
      dismissedAvailableVersion: versionKey(store.state)
    })),

  dismissDownloaded: () =>
    set((store) => ({
      dismissedDownloadedVersion: versionKey(store.state)
    }))
}));
