import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reconcileLinuxStartup, setLaunchAtStartup } from '@main/services/startupService';

let profile: string;
let file: string;
vi.mock('electron', () => ({ app: { getPath: () => profile, isPackaged: true } }));
vi.mock('@main/appIdentity', () => ({ APP_ID: 'cosmo-test', APP_NAME: 'Cosmo Downloader' }));

const image = '/new folder/Cosmo 100%.AppImage';
const entry = (target: string): string =>
  `[Desktop Entry]\nType=Application\nName=Cosmo Downloader\nExec="${target}"\nTerminal=false\n`;

beforeEach(async () => {
  // Simulated Linux paths start with /, which Windows resolves on the working drive.
  const root = process.platform === 'win32' ? process.cwd() : tmpdir();
  profile = await mkdtemp(join(root, 'cosmo-startup-'));
  file = join(profile, 'autostart', 'cosmo-test.desktop');
  await mkdir(dirname(file));
  vi.stubGlobal('process', { ...process, platform: 'linux' });
  vi.stubEnv('APPIMAGE', image);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(profile, { force: true, recursive: true });
});

describe('Linux login repair on first AppImage launch', () => {
  it.each(['/old folder/Cosmo-1.0.0.AppImage', '/old/100%% \\\\$Cosmo.AppImage'])(
    'repairs a missing target at %s and preserves quoting',
    async (oldImage) => {
      await writeFile(file, entry(oldImage));
      await reconcileLinuxStartup(true);
      expect(await readFile(file, 'utf8')).toBe(entry('/new folder/Cosmo 100%%.AppImage'));
    }
  );

  it.each([
    entry('/new folder/Cosmo 100%%.AppImage'),
    entry('/opt/Cosmo.AppImage') + 'Hidden=true\n',
    entry('/opt/Cosmo.AppImage" "--custom'),
    entry('/opt/Cosmo.AppImage').replace('Name=Cosmo Downloader', 'Name=Custom')
  ])('leaves stable and user-managed entries intact', async (current) => {
    await writeFile(file, current);
    await reconcileLinuxStartup(true);
    expect(await readFile(file, 'utf8')).toBe(current);
  });

  it('respects a disabled or externally removed entry', async () => {
    await reconcileLinuxStartup(true);
    expect(existsSync(file)).toBe(false);
    const current = entry('/old/Cosmo.AppImage');
    await writeFile(file, current);
    await reconcileLinuxStartup(false);
    expect(await readFile(file, 'utf8')).toBe(current);
  });

  it('never redirects a login item from another existing copy', async () => {
    const oldPath = join(profile, 'previous.AppImage');
    await writeFile(oldPath, '');
    // Linux-style absolute path, also accepted by Windows for the current drive.
    const current = entry(oldPath.replaceAll('\\', '/').replace(/^[A-Za-z]:/, ''));
    await writeFile(file, current);
    await reconcileLinuxStartup(true);
    expect(await readFile(file, 'utf8')).toBe(current);
  });

  it('lets a concurrent preference change to off win over a pending repair', async () => {
    await writeFile(file, entry('/old/Cosmo.AppImage'));
    await Promise.all([reconcileLinuxStartup(true), setLaunchAtStartup(false)]);
    expect(existsSync(file)).toBe(false);
  });
});
