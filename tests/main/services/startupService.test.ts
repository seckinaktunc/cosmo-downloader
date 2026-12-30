import { app } from 'electron';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLaunchAtStartup } from '@main/services/startupService';

const environment = vi.hoisted(() => ({ packaged: false }));
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return environment.packaged;
    },
    setLoginItemSettings: vi.fn(),
    getAppPath: () => join(root, 'out-v2'),
    getPath: (name: string) => join(root, name)
  }
}));
vi.mock('@main/appIdentity', () => ({
  APP_ID: 'cosmo-test',
  APP_NAME: 'Cosmo Downloader'
}));
// These tests must never touch the real user's login settings.
vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
  rename: vi.fn(),
  rm: vi.fn()
}));

const root = join(process.cwd(), 'Mock User & Projects');
const script = join(root, 'scripts', 'dev-v2.mjs');
const node = join(root, 'Node JS', 'node');

function platform(name: NodeJS.Platform, packaged = false): void {
  vi.stubGlobal('process', { ...process, platform: name });
  environment.packaged = packaged;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('COSMO_DEV_NODE', node);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('opt-in launch at startup', () => {
  it('registers the absolute V2 launcher with Node on Windows and removes only that entry', async () => {
    platform('win32');
    await setLaunchAtStartup(true);
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({
      openAtLogin: true,
      name: 'Cosmo Downloader V2 Dev',
      path: node,
      args: [script]
    });
    vi.stubEnv('COSMO_DEV_NODE', undefined);
    await setLaunchAtStartup(false);
    expect(app.setLoginItemSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        openAtLogin: false,
        name: 'Cosmo Downloader V2 Dev'
      })
    );
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('uses the packaged Windows executable instead of the development launcher', async () => {
    platform('win32', true);
    await setLaunchAtStartup(true);
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({
      openAtLogin: true,
      name: 'Cosmo Downloader',
      path: process.execPath,
      args: []
    });
  });

  it('supports already running dev sessions launched from npm', async () => {
    platform('win32');
    vi.stubEnv('COSMO_DEV_NODE', undefined);
    vi.stubEnv('npm_node_execpath', node);
    await setLaunchAtStartup(true);
    expect(app.setLoginItemSettings).toHaveBeenCalledWith(
      expect.objectContaining({ openAtLogin: true, path: node, args: [script] })
    );
  });

  it('refuses an invalid dev launcher instead of registering an empty Electron window', async () => {
    platform('win32');
    vi.stubEnv('COSMO_DEV_NODE', 'node');
    await expect(setLaunchAtStartup(true)).rejects.toThrow('dev:v2');
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it('delegates to native macOS login item settings for the installed app', async () => {
    platform('darwin', true);
    await setLaunchAtStartup(true);
    await setLaunchAtStartup(false);
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true });
    expect(app.setLoginItemSettings).toHaveBeenLastCalledWith({ openAtLogin: false });
    expect(mkdir).not.toHaveBeenCalled();
  });

  it('launches the dev command as separate XML-escaped arguments on macOS', async () => {
    platform('darwin');
    await setLaunchAtStartup(true);
    const file = join(root, 'home', 'Library', 'LaunchAgents', 'cosmo-test.v2-dev.plist');
    expect(rename).toHaveBeenCalledWith(expect.any(String), file);
    const content = vi.mocked(writeFile).mock.calls[0][1];
    expect(content).toContain(`<string>${node.replace('&', '&amp;')}</string>`);
    expect(content).toContain(`<string>${script.replace('&', '&amp;')}</string>`);
    await setLaunchAtStartup(false);
    expect(rm).toHaveBeenLastCalledWith(file, { force: true });
  });

  it('keeps Linux startup entries under the current user and quotes the AppImage filename', async () => {
    platform('linux', true);
    vi.stubEnv('APPIMAGE', '/opt/disks/Cosmo 100%.AppImage');
    await setLaunchAtStartup(true);
    const file = join(root, 'appData', 'autostart', 'cosmo-test.desktop');
    expect(rename).toHaveBeenCalledWith(expect.any(String), file);
    expect(vi.mocked(writeFile).mock.calls[0][1]).toContain(
      'Exec="/opt/disks/Cosmo 100%%.AppImage"\n'
    );
    await setLaunchAtStartup(false);
    expect(rm).toHaveBeenLastCalledWith(file, { force: true });
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it('launches Linux development through Node and keeps it separate from the packaged app', async () => {
    platform('linux');
    await setLaunchAtStartup(true);
    const content = vi.mocked(writeFile).mock.calls[0][1];
    expect(content).toContain('Node JS');
    expect(content).toContain('dev-v2.mjs"');
    expect(rename).toHaveBeenCalledWith(
      expect.any(String),
      join(root, 'appData', 'autostart', 'cosmo-test.v2-dev.desktop')
    );
  });

  it('surfaces errors without replacing the previous configuration', async () => {
    platform('linux');
    vi.mocked(writeFile).mockRejectedValueOnce(new Error('Read-only volume'));
    await expect(setLaunchAtStartup(true)).rejects.toThrow('Read-only volume');
    expect(rename).not.toHaveBeenCalled();
    expect(rm).toHaveBeenCalledWith(expect.stringMatching(/\.tmp$/), { force: true });
  });
});
