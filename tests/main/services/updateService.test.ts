import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { EventEmitter } from 'events';
import { autoUpdater as nativeUpdater } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings } from '@shared/types';
import { setLaunchAtStartup } from '@main/services/startupService';
import {
  ensureMacUpdateConfigFile,
  getMacUpdateConfigPath,
  getReleasePageUrl,
  UpdateService
} from '@main/services/updateService';

let profile: string;
vi.mock('@main/appIdentity', () => ({ APP_ID: 'cosmo-test', APP_NAME: 'Cosmo Downloader' }));
vi.mock('electron', async () => ({
  autoUpdater: new (await import('node:events')).EventEmitter(),
  app: {
    isPackaged: true,
    getVersion: () => '1.2.3',
    getPath: () => profile
  },
  webContents: {
    getAllWebContents: () => []
  }
}));

vi.mock('electron-updater', async (load) => ({
  AppImageUpdater: (await load<typeof import('electron-updater')>()).AppImageUpdater,
  autoUpdater: {
    autoDownload: false,
    autoInstallOnAppQuit: true,
    allowPrerelease: false,
    logger: null,
    on: vi.fn(),
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn()
  }
}));

const logError = vi.hoisted(() => vi.fn());
vi.mock('electron-log/main', () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: logError
  }
}));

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

class FakeUpdater extends EventEmitter {
  autoDownload = true;
  autoInstallOnAppQuit = false;
  allowPrerelease = true;
  logger: unknown = null;
  updateConfigPath: string | undefined;
  feedUrl = 'https://github.com/seckinaktunc/cosmo-downloader';
  feedConfig: {
    provider: 'generic';
    url: string;
    channel: string;
  } | null = null;
  checkForUpdates = vi.fn(async () => ({}));
  downloadUpdate = vi.fn(async () => []);
  quitAndInstall = vi.fn();
  getFeedURL = vi.fn(() => this.feedUrl);
  setFeedURL = vi.fn((options: { provider: 'generic'; url: string; channel: string }) => {
    this.feedConfig = options;
    this.feedUrl = options.url;
  });
}

function createService({
  settings = {},
  updater = new FakeUpdater(),
  isPackaged = true,
  allowDevelopmentChecks = false,
  isMediaBusy = false,
  now = new Date('2026-04-19T10:00:00.000Z'),
  platform = 'linux',
  arch = 'x64',
  userDataPath
}: {
  settings?: Partial<AppSettings>;
  updater?: FakeUpdater;
  isPackaged?: boolean;
  allowDevelopmentChecks?: boolean;
  isMediaBusy?: boolean;
  now?: Date;
  platform?: NodeJS.Platform;
  arch?: string;
  userDataPath?: string;
} = {}): { service: UpdateService; updater: FakeUpdater } {
  const settingsService = { get: (): AppSettings => ({ ...baseSettings, ...settings }) };
  const service = new UpdateService(settingsService, {
    updater,
    isPackaged: () => isPackaged,
    allowDevelopmentChecks,
    isMediaBusy: () => isMediaBusy,
    now: () => now,
    platform,
    arch,
    userDataPath
  });

  return { service, updater };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Simulated Linux paths start with /, which Windows resolves on the working drive.
  const root = process.platform === 'win32' ? process.cwd() : tmpdir();
  profile = mkdtempSync(join(root, 'cosmo-update-profile-'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(profile, { recursive: true, force: true });
});

describe('getReleasePageUrl', () => {
  it('builds the GitHub tag URL for a version', () => {
    expect(getReleasePageUrl('1.2.3')).toBe(
      'https://github.com/seckinaktunc/cosmo-downloader/releases/tag/v1.2.3'
    );
  });
});

describe('UpdateService', () => {
  it.each(['renamed', 'disabled', 'custom', 'removed', 'still exists', 'missing target'])(
    'repairs only the owned login item before an AppImage quit handler returns (%s)',
    async (scenario) => {
      const oldImage = join(profile, 'Cosmo-1.0.0.AppImage')
        .replaceAll('\\', '/')
        .replace(/^[A-Za-z]:/, '');
      const newImage = oldImage.replace('1.0.0.AppImage', '100%-2.0.0.AppImage');
      const file = join(profile, 'autostart', 'cosmo-test.desktop');
      vi.stubGlobal('process', { ...process, platform: 'linux' });
      vi.stubEnv('APPIMAGE', oldImage);
      await setLaunchAtStartup(true);
      const original = readFileSync(file, 'utf8');
      const { updater } = createService({ settings: { launchAtStartup: scenario !== 'disabled' } });
      if (scenario === 'custom') writeFileSync(file, original + 'Hidden=true\n');
      if (scenario === 'removed') rmSync(file);
      if (scenario === 'still exists')
        writeFileSync(join(profile, 'Cosmo-1.0.0.AppImage'), 'second copy');
      if (scenario !== 'missing target')
        writeFileSync(join(profile, 'Cosmo-100%-2.0.0.AppImage'), 'new build');

      updater.emit('appimage-filename-updated', newImage);

      // Auto-install on ordinary quit has no subsequent event loop turn or relaunch.
      if (scenario === 'removed') expect(existsSync(file)).toBe(false);
      else if (scenario === 'renamed')
        expect(readFileSync(file, 'utf8')).toBe(original.replace('1.0.0.', '100%%-2.0.0.'));
      else
        expect(readFileSync(file, 'utf8')).toBe(
          original + (scenario === 'custom' ? 'Hidden=true\n' : '')
        );
    }
  );

  it('writes a mac updater config file that electron-updater can read later', () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'cosmo-updater-config-'));

    try {
      const configPath = ensureMacUpdateConfigFile(userDataPath, 'arm64');

      expect(configPath).toBe(getMacUpdateConfigPath(userDataPath));
      expect(readFileSync(configPath, 'utf8')).toContain('channel: "latest-arm64"');
      expect(readFileSync(configPath, 'utf8')).toContain(
        'updaterCacheDirName: "cosmo-downloader-updater"'
      );
    } finally {
      rmSync(userDataPath, { recursive: true, force: true });
    }
  });

  it('configures an arch-specific generic feed for packaged arm64 mac builds', () => {
    const updater = new FakeUpdater();
    const userDataPath = mkdtempSync(join(tmpdir(), 'cosmo-updater-service-'));

    createService({
      updater,
      platform: 'darwin',
      arch: 'arm64',
      userDataPath
    });

    try {
      expect(updater.setFeedURL).toHaveBeenCalledWith({
        provider: 'generic',
        url: 'https://github.com/seckinaktunc/cosmo-downloader/releases/latest/download/',
        channel: 'latest-arm64'
      });
      expect(updater.updateConfigPath).toBe(getMacUpdateConfigPath(userDataPath));
    } finally {
      rmSync(userDataPath, { recursive: true, force: true });
    }
  });

  it('configures an arch-specific generic feed for packaged x64 mac builds', () => {
    const updater = new FakeUpdater();
    createService({
      updater,
      platform: 'darwin',
      arch: 'x64'
    });

    expect(updater.setFeedURL).toHaveBeenCalledWith({
      provider: 'generic',
      url: 'https://github.com/seckinaktunc/cosmo-downloader/releases/latest/download/',
      channel: 'latest-x64'
    });
  });

  it.each(['ready', 'error', 'continue'])(
    'waits for the Mac native update before handing off (%s)',
    async (outcome) => {
      const userDataPath = mkdtempSync(join(tmpdir(), 'cosmo-updater-mac-'));
      try {
        const { service, updater } = createService({ platform: 'darwin', userDataPath });
        const finish = service.onStateChange((state) => {
          if (state.status === 'downloaded') service.install();
        });
        updater.emit('update-available', { version: '2.0.0' });
        await service.download();
        updater.emit('update-downloaded', { version: '2.0.0' });
        expect(service.getState().status).toBe('downloading');
        expect(service.install().ok).toBe(false);
        expect(updater.quitAndInstall).not.toHaveBeenCalled();
        if (outcome === 'continue') finish();
        if (outcome === 'error') updater.emit('error', Error('Mac handoff failed'));
        nativeUpdater.emit('update-downloaded');
        nativeUpdater.emit('update-downloaded');
        expect(service.getState().status).toBe(outcome === 'error' ? 'error' : 'downloaded');
        expect(updater.quitAndInstall).toHaveBeenCalledTimes(outcome === 'ready' ? 1 : 0);
        expect(nativeUpdater.listenerCount('update-downloaded')).toBe(0);
        finish();
      } finally {
        nativeUpdater.removeAllListeners();
        rmSync(userDataPath, { recursive: true, force: true });
      }
    }
  );

  it('keeps the existing updater provider on non-mac builds', () => {
    const updater = new FakeUpdater();
    createService({
      updater,
      platform: 'linux',
      arch: 'x64'
    });

    expect(updater.setFeedURL).not.toHaveBeenCalled();
  });

  it('guards manual checks in unpackaged builds', async () => {
    const { service, updater } = createService({ isPackaged: false });

    const result = await service.checkNow();

    expect(result.ok).toBe(true);
    expect(service.getState().status).toBe('unavailable');
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
  });

  it.each([
    ['v1.10.0', 'available'],
    ['v1.2.3', 'not_available'],
    ['v1.0.1', 'not_available']
  ])(
    'checks stable releases in development without running the installer (%s)',
    async (tag, status) => {
      const fetchRelease = vi.fn(async () => Response.json({ tag_name: tag }));
      vi.stubGlobal('fetch', fetchRelease);
      const { service, updater } = createService({
        isPackaged: false,
        allowDevelopmentChecks: true
      });
      const states: string[] = [];
      service.onStateChange((state) => states.push(state.status));
      const result = await service.checkNow();
      expect(result).toMatchObject({
        ok: true,
        data: { status, updateInfo: { version: tag.slice(1) } }
      });
      expect(states).toEqual(['checking', status]);
      expect(fetchRelease).toHaveBeenCalledWith(
        'https://api.github.com/repos/seckinaktunc/cosmo-downloader/releases/latest',
        expect.anything()
      );
      expect(updater.checkForUpdates).not.toHaveBeenCalled();
      expect((await service.download()).ok).toBe(false);
      expect((await service.retryDownload()).ok).toBe(false);
      expect(service.install().ok).toBe(false);
      expect(updater.downloadUpdate).not.toHaveBeenCalled();
      expect(updater.quitAndInstall).not.toHaveBeenCalled();
    }
  );

  it('does not mistake a failed or malformed release lookup for a current version', async () => {
    const fetchRelease = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ tag_name: 'not-a-version' }));
    vi.stubGlobal('fetch', fetchRelease);
    const { service } = createService({ isPackaged: false, allowDevelopmentChecks: true });
    expect((await service.checkNow()).ok).toBe(false);
    expect(service.getState().error).toContain('503');
    expect((await service.checkNow()).ok).toBe(false);
    expect(service.getState().status).toBe('error');
  });

  it('uses the configured updater for a packaged build even if dev checks are enabled', async () => {
    const { service, updater } = createService({ allowDevelopmentChecks: true });
    await service.checkNow();
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
  });

  it('returns early when automaticUpdates is off without invoking the updater', async () => {
    const { service, updater } = createService({ settings: { automaticUpdates: false } });

    await service.checkOnLaunch();

    expect(updater.checkForUpdates).not.toHaveBeenCalled();
  });

  it('runs launch checks regardless of the previous timestamp', async () => {
    const { service, updater } = createService({
      settings: {
        automaticUpdates: true,
        lastAutomaticUpdateCheckAt: '2026-04-19T09:59:59.000Z'
      }
    });

    await service.checkOnLaunch();

    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('lets manual checks bypass any throttle', async () => {
    const { service, updater } = createService({
      settings: { lastAutomaticUpdateCheckAt: '2026-04-19T09:00:00.000Z' }
    });

    await service.checkNow();

    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('logs launch check failures without surfacing an error state', async () => {
    const updater = new FakeUpdater();
    updater.checkForUpdates.mockRejectedValueOnce(new Error('Network failed'));
    const { service } = createService({ updater });

    await service.checkOnLaunch();

    expect(service.getState().status).toBe('idle');
    expect(service.getState().error).toBeUndefined();
    expect(logError).toHaveBeenCalled();
  });

  it('omits URLs and local paths from updater errors and diagnostics', async () => {
    const updater = new FakeUpdater();
    updater.checkForUpdates.mockRejectedValueOnce(
      new Error(
        'Could not fetch https://example.test/PRIVATE_URL for C:\\Users\\PRIVATE_USER\\cache'
      )
    );
    const { service } = createService({ updater });
    const failure = await service.checkNow();
    expect(failure.ok).toBe(false);
    expect(JSON.stringify([failure, service.getState(), logError.mock.calls])).not.toContain(
      'PRIVATE_'
    );
  });

  it('surfaces manual check failures', async () => {
    const updater = new FakeUpdater();
    updater.checkForUpdates.mockRejectedValueOnce(new Error('Network failed'));
    const { service } = createService({ updater });

    const result = await service.checkNow();

    expect(result.ok).toBe(false);
    expect(service.getState().status).toBe('error');
    expect(service.getState().error).toBe('Network failed');
  });

  it('install calls quitAndInstall with isSilent=true and isForceRunAfter=true', () => {
    const updater = new FakeUpdater();
    const { service } = createService({ updater });
    updater.emit('update-downloaded', { version: '1.2.3' });

    service.install();

    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it.each(['error event', 'throw'])(
    'returns a failed install result for a synchronous %s',
    (failure) => {
      const { service, updater } = createService();
      updater.emit('update-downloaded', { version: '1.2.3' });
      updater.quitAndInstall.mockImplementationOnce(() => {
        const error = new Error('Missing installer path');
        if (failure === 'throw') throw error;
        updater.emit('error', error);
      });
      expect(service.install()).toMatchObject({
        ok: false,
        error: { message: 'Missing installer path' }
      });
      expect(service.getState().status).toBe('error');
    }
  );

  it('blocks install while media work is active', () => {
    const updater = new FakeUpdater();
    const { service } = createService({ updater, isMediaBusy: true });
    updater.emit('update-downloaded', { version: '1.2.3' });

    const result = service.install();

    expect(result.ok).toBe(false);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('retryDownload invokes downloadUpdate exactly once', async () => {
    const updater = new FakeUpdater();
    const { service } = createService({ updater });

    await service.retryDownload();

    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it('notifies state-change listeners when state transitions', () => {
    const updater = new FakeUpdater();
    const { service } = createService({ updater });
    const listener = vi.fn();
    const unsubscribe = service.onStateChange(listener);

    updater.emit('update-available', { version: '1.2.3' });

    expect(listener).toHaveBeenCalled();
    const lastCall = listener.mock.calls.at(-1)?.[0];
    expect(lastCall?.status).toBe('available');

    unsubscribe();
    listener.mockClear();
    updater.emit('update-not-available', { version: '1.2.4' });
    expect(listener).not.toHaveBeenCalled();
  });
});
