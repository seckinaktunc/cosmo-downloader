import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineUpdateState } from '@shared/engineUpdate';
import type { IpcResult, UpdateState } from '@shared/types';
import { useUpdateStore } from '@renderer/stores/updateStore';

function ok<T>(data: T): IpcResult<T> {
  return { ok: true, data };
}

function fail<T>(message: string): IpcResult<T> {
  return { ok: false, error: { code: 'PROCESS_FAILED', message } };
}

function installCosmoMock(initialState: UpdateState = { status: 'idle' }): {
  checkNow: ReturnType<typeof vi.fn>;
  checkEngine: ReturnType<typeof vi.fn>;
  download: ReturnType<typeof vi.fn>;
  install: ReturnType<typeof vi.fn>;
} {
  const checkNow = vi.fn(async () => ok({ status: 'not_available' as const }));
  const checkEngine = vi.fn(async () =>
    ok<EngineUpdateState>({ status: 'current', currentVersion: '2026.12.12' })
  );
  const download = vi.fn(async () => ok({ status: 'downloading' as const }));
  const install = vi.fn(async () => ok(initialState));

  vi.stubGlobal('window', {
    cosmo: {
      updates: {
        getState: vi.fn(async () => ok(initialState)),
        checkNow,
        checkEngine,
        download,
        install,
        onState: vi.fn()
      }
    }
  });

  return { checkNow, checkEngine, download, install };
}

beforeEach(() => {
  vi.unstubAllGlobals();
  useUpdateStore.setState({
    state: { status: 'idle' },
    engine: undefined,
    engineAction: undefined,
    isSubscribed: false,
    dismissedAvailableVersion: undefined,
    dismissedDownloadedVersion: undefined
  });
});

describe('useUpdateStore', () => {
  it('loads update state through preload', async () => {
    installCosmoMock({ status: 'available', updateInfo: { version: '1.2.3' } });

    await useUpdateStore.getState().load();

    expect(useUpdateStore.getState().state.status).toBe('available');
    expect(useUpdateStore.getState().state.updateInfo?.version).toBe('1.2.3');
  });

  it('runs manual update checks', async () => {
    const { checkNow, checkEngine } = installCosmoMock();

    await useUpdateStore.getState().checkNow();

    expect(checkNow).toHaveBeenCalledTimes(1);
    expect(checkEngine).not.toHaveBeenCalled();
    expect(useUpdateStore.getState().state.status).toBe('not_available');
  });

  it('checks the app and engine together, suppresses repeated clicks and installs only on request', async () => {
    const { checkNow, checkEngine } = installCosmoMock();
    const components = [{ name: 'Deno', status: 'current', currentVersion: '2.9.8' }];
    checkEngine
      .mockResolvedValueOnce(
        ok({ status: 'available', currentVersion: '1', latestVersion: '2', components })
      )
      .mockResolvedValueOnce(ok({ status: 'updated', currentVersion: '2' }));
    const request = useUpdateStore.getState().checkAll();
    expect(useUpdateStore.getState().engineAction).toBe('checking');
    await useUpdateStore.getState().checkAll();
    await request;
    expect(checkNow).toHaveBeenCalledOnce();
    expect(checkEngine).toHaveBeenCalledExactlyOnceWith('check');
    expect(useUpdateStore.getState().engine?.status).toBe('available');
    await useUpdateStore.getState().load();
    expect(useUpdateStore.getState().engine?.latestVersion).toBe('2');
    await useUpdateStore.getState().checkEngine('install');
    expect(checkEngine).toHaveBeenLastCalledWith('install');
    expect(useUpdateStore.getState().engine?.status).toBe('updated');
    expect(useUpdateStore.getState().engine?.components).toEqual(components);
    expect(useUpdateStore.getState().engineAction).toBeUndefined();
  });

  it('distinguishes automatic component checks from manual installs', async () => {
    const { checkNow, checkEngine } = installCosmoMock();
    await useUpdateStore.getState().checkEngine('automatic');
    expect(checkEngine).toHaveBeenCalledExactlyOnceWith('automatic');
    expect(checkNow).not.toHaveBeenCalled();
    expect(useUpdateStore.getState().engine?.status).toBe('current');
  });

  it('reports app and engine failures independently', async () => {
    const { checkNow, checkEngine } = installCosmoMock();
    checkNow.mockRejectedValueOnce(new Error('App unavailable'));
    await useUpdateStore.getState().checkAll();
    expect(useUpdateStore.getState().state.error).toBe('App unavailable');
    expect(useUpdateStore.getState().engine?.status).toBe('current');
    checkEngine.mockResolvedValueOnce(fail('Engine unavailable'));
    await useUpdateStore.getState().checkAll();
    expect(useUpdateStore.getState().state.status).toBe('not_available');
    expect(useUpdateStore.getState().engine?.error).toBe('Engine unavailable');
  });

  it('runs update download and install actions', async () => {
    const { download, install } = installCosmoMock();

    await useUpdateStore.getState().download();
    await useUpdateStore.getState().install();

    expect(download).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledTimes(1);
  });

  it('updates the packaged app and engine once without forcing a restart', async () => {
    const { download, install, checkEngine, checkNow } = installCosmoMock();
    const components = [
      {
        name: 'FFmpeg' as const,
        currentVersion: '8',
        latestVersion: '9',
        status: 'available' as const
      }
    ];
    useUpdateStore.setState({
      state: { status: 'available', updateInfo: { version: '1.2.3' } },
      engine: { status: 'available', currentVersion: '2026.10.26', components }
    });
    download.mockResolvedValueOnce(ok({ status: 'downloaded' }));
    checkEngine.mockResolvedValueOnce(ok({ status: 'updated', currentVersion: '2026.12.12' }));
    const request = useUpdateStore.getState().updateAll(true);
    await useUpdateStore.getState().updateAll(true);
    await useUpdateStore.getState().checkAll();
    await request;
    expect(download).toHaveBeenCalledOnce();
    expect(checkEngine).toHaveBeenCalledExactlyOnceWith('install');
    expect(install).not.toHaveBeenCalled();
    expect(checkNow).not.toHaveBeenCalled();
    expect(useUpdateStore.getState()).toMatchObject({
      updatingAll: false,
      state: { status: 'downloaded' },
      engine: { status: 'updated', components }
    });
    await useUpdateStore.getState().checkAll();
    expect(checkNow).not.toHaveBeenCalled();
    expect(useUpdateStore.getState().state.status).toBe('downloaded');
  });

  it('updates only yt-dlp in development and skips components bundled with the app', async () => {
    const { download, install, checkEngine } = installCosmoMock();
    useUpdateStore.setState({
      state: { status: 'available', updateInfo: { version: '1.2.3' } },
      engine: {
        status: 'available',
        currentVersion: '2026.10.26',
        components: [
          { name: 'Deno', currentVersion: '2.9.8', latestVersion: '2.9.10', status: 'available' }
        ]
      }
    });
    await useUpdateStore.getState().updateAll(false);
    await useUpdateStore.getState().updateAll(false);
    expect(download).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    expect(checkEngine).toHaveBeenCalledExactlyOnceWith('install');
    expect(useUpdateStore.getState().state.status).toBe('available');
  });

  it('retains a successful engine result when the app download fails', async () => {
    const { download, checkEngine } = installCosmoMock();
    useUpdateStore.setState({
      state: { status: 'available' },
      engine: { status: 'available', currentVersion: '2026.10.26' }
    });
    download.mockRejectedValueOnce(new Error('Network unavailable'));
    checkEngine.mockResolvedValueOnce(ok({ status: 'updated', currentVersion: '2026.12.12' }));
    await useUpdateStore.getState().updateAll(true);
    expect(useUpdateStore.getState()).toMatchObject({
      updatingAll: false,
      state: { status: 'error', error: 'Network unavailable' },
      engine: { status: 'updated' }
    });
  });

  it('stores action errors in update state without clearing existing status', async () => {
    const { install } = installCosmoMock({
      status: 'downloaded',
      updateInfo: { version: '1.2.3' }
    });
    install.mockResolvedValueOnce(fail('Finish active downloads before restarting.'));
    useUpdateStore.setState({ state: { status: 'downloaded', updateInfo: { version: '1.2.3' } } });

    await useUpdateStore.getState().install();

    expect(useUpdateStore.getState().state.status).toBe('downloaded');
    expect(useUpdateStore.getState().state.error).toBe(
      'Finish active downloads before restarting.'
    );
  });
});
