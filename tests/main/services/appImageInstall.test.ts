import { createHash } from 'node:crypto';
import {
  copyFileSync,
  linkSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLinuxUpdater, replaceAppImage } from '@main/services/appImageInstall';

const { launch, silent, onQuit } = vi.hoisted(() => ({
  launch: vi.fn(),
  silent: vi.fn(),
  onQuit: vi.fn<(handler: (code: number) => void) => void>()
}));
vi.mock('electron', () => ({ app: { relaunch: launch } }));
vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>();
  return { ...fs, linkSync: vi.fn(fs.linkSync), copyFileSync: vi.fn(fs.copyFileSync) };
});
vi.mock('node:child_process', async (load) => ({
  ...(await load<typeof import('node:child_process')>()),
  execFileSync: silent
}));
// Use the installed BaseUpdater.install and quit handler, with no real Electron session or launch.
vi.mock('electron-updater', async (load) => {
  const upstream = await load<typeof import('electron-updater')>();
  return {
    AppImageUpdater: class extends upstream.AppImageUpdater {
      constructor() {
        super(null, { version: '1.0.0', onQuit, baseCachePath: directory });
        this.logger = null;
      }
    }
  };
});

let directory: string;
let current: string;
let installer: string;
let destination: string;
const contents = 'verified replacement';
const digest = createHash('sha512').update(contents).digest('base64');

beforeEach(() => {
  vi.clearAllMocks();
  directory = mkdtempSync(join(tmpdir(), 'cosmo-appimage-'));
  mkdirSync(join(directory, 'pending'));
  current = join(directory, 'Cosmo-1.0.0.AppImage');
  installer = join(directory, 'pending', 'Cosmo-2.0.0.AppImage');
  destination = join(directory, 'Cosmo-2.0.0.AppImage');
  writeFileSync(current, 'original');
  writeFileSync(installer, contents);
  vi.stubEnv('APPIMAGE', current);
});

afterEach(() => {
  vi.unstubAllEnvs();
  const leftovers = readdirSync(directory).filter((name) => name.startsWith('.cosmo-update-'));
  rmSync(directory, { recursive: true, force: true });
  expect(leftovers).toEqual([]);
});

describe('AppImage installation', () => {
  it.each(['missing', 'empty', 'damaged', 'occupied'])(
    'preserves the original when the update is %s',
    (problem) => {
      if (problem === 'missing') rmSync(installer);
      if (problem === 'empty') writeFileSync(installer, '');
      if (problem === 'damaged') writeFileSync(installer, contents.slice(1));
      if (problem === 'occupied') writeFileSync(destination, 'other installation');
      expect(() => replaceAppImage(current, installer, digest)).toThrow();
      expect(readFileSync(current, 'utf8')).toBe('original');
      if (problem === 'occupied')
        expect(readFileSync(destination, 'utf8')).toBe('other installation');
      else expect(existsSync(destination)).toBe(false);
    }
  );

  it.each([false, true])(
    'verifies the final copy when hard links are unsupported (damaged %s)',
    async (damaged) => {
      vi.mocked(linkSync).mockImplementationOnce(() => {
        throw Object.assign(new Error('No hard links'), { code: 'EOPNOTSUPP' });
      });
      if (damaged) {
        const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
        vi.mocked(copyFileSync)
          .mockImplementationOnce(actual.copyFileSync)
          .mockImplementationOnce((_, to) => writeFileSync(to, 'partial'));
        expect(() => replaceAppImage(current, installer, digest)).toThrow(/checksum/);
        expect(readFileSync(current, 'utf8')).toBe('original');
        expect(existsSync(destination)).toBe(false);
      } else {
        expect(replaceAppImage(current, installer, digest)).toBe(destination);
        expect(readFileSync(destination, 'utf8')).toBe(contents);
        expect(existsSync(current)).toBe(false);
      }
    }
  );

  it('retains a custom filename and verifies staged bytes before replacing it', () => {
    const renamed = join(directory, 'My custom name.AppImage');
    writeFileSync(renamed, 'original');
    expect(() => replaceAppImage(renamed, installer, 'stale')).toThrow(/checksum/);
    expect(readFileSync(renamed, 'utf8')).toBe('original');
    expect(replaceAppImage(renamed, installer, digest)).toBe(renamed);
    expect(readFileSync(renamed, 'utf8')).toBe(contents);
    expect(existsSync(installer)).toBe(false);
    expect(existsSync(destination)).toBe(false);
    if (process.platform !== 'win32') expect(statSync(renamed).mode & 0o111).toBe(0o111);
  });

  it.each(['damaged', 'empty', 'occupied'])(
    'retries in the same session after a failed install (%s)',
    async (problem) => {
      const updater = createLinuxUpdater();
      updater.disableDifferentialDownload = true;
      const download = vi.fn(async (_url: URL, file: string) => writeFileSync(file, contents));
      const info = { url: 'Cosmo-2.0.0.AppImage', sha512: digest };
      const url = new URL(info.url, 'https://example.invalid/');
      // Exercise the installed cache, download and quit paths without any network traffic.
      Object.assign(updater, {
        configOnDisk: { value: Promise.resolve({ updaterCacheDirName: '.' }) },
        updateInfoAndProvider: {
          info: { version: '2.0.0', files: [info] },
          provider: { resolveFiles: () => [{ info, url }] }
        },
        httpExecutor: { download }
      });
      rmSync(installer);
      await updater.downloadUpdate();
      expect(readFileSync(installer, 'utf8')).toBe(contents);
      if (problem === 'occupied') writeFileSync(destination, 'other installation');
      else writeFileSync(installer, problem === 'empty' ? '' : 'damaged');

      const error = vi.fn();
      updater.on('error', error);
      updater.quitAndInstall(true, true);
      expect(error).toHaveBeenCalledOnce();
      expect(launch).not.toHaveBeenCalled();
      expect(readFileSync(current, 'utf8')).toBe('original');

      if (problem === 'occupied') rmSync(destination);
      await updater.downloadUpdate();
      expect(download).toHaveBeenCalledTimes(problem === 'occupied' ? 1 : 2);
      expect(updater.install(true, true)).toBe(true);
      expect(readFileSync(destination, 'utf8')).toBe(contents);
      expect(launch).toHaveBeenCalledOnce();
    }
  );

  it.each(['quit', 'restart', 'missing'])('uses the pinned updater lifecycle for %s', (action) => {
    const updater = createLinuxUpdater();
    const events: string[] = [];
    updater.on('appimage-filename-updated', (file) => {
      events.push(file);
      expect(existsSync(current)).toBe(false);
      expect(readFileSync(file, 'utf8')).toBe(contents);
    });
    const error = vi.fn();
    updater.on('error', error);
    Object.defineProperty(updater, 'downloadedUpdateHelper', {
      value: { file: installer, downloadedFileInfo: { sha512: digest } }
    });
    if (action === 'missing') rmSync(installer);
    if (action === 'restart') expect(updater.install(true, true)).toBe(true);
    else {
      updater.autoInstallOnAppQuit = true;
      Reflect.get(updater, 'addQuitHandler').call(updater);
      onQuit.mock.calls[0][0](0);
    }
    if (action === 'missing') {
      expect(error).toHaveBeenCalledOnce();
      expect(events).toEqual([]);
      expect(readFileSync(current, 'utf8')).toBe('original');
      expect(launch).not.toHaveBeenCalled();
      expect(silent).not.toHaveBeenCalled();
      return;
    }
    expect(error).not.toHaveBeenCalled();
    expect(events).toEqual([destination]);
    expect(existsSync(installer)).toBe(false);
    if (action === 'restart') {
      expect(launch).toHaveBeenCalledWith({ execPath: destination, args: [] });
      expect(silent).not.toHaveBeenCalled();
    } else {
      expect(silent).toHaveBeenCalledWith(destination, [], {
        env: expect.objectContaining({
          APPIMAGE_SILENT_INSTALL: 'true',
          APPIMAGE_EXIT_AFTER_INSTALL: 'true'
        })
      });
      expect(launch).not.toHaveBeenCalled();
    }
  });
});
