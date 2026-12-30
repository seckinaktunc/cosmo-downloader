import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ChildProcess } from 'node:child_process';
import {
  getLinuxSmokeTestArgs,
  getLinuxAppImageArtifactWithFs,
  verifyDesktopEntry,
  verifyLinuxPackage
} from '../../scripts/verify-linux-package.mjs';

describe('getLinuxAppImageArtifactWithFs', () => {
  it('picks the newest AppImage artifact in the dist directory', () => {
    const artifact = getLinuxAppImageArtifactWithFs('dist', {
      readDir: () => ['cosmo-downloader-1.0.4.AppImage', 'cosmo-downloader-1.0.3.AppImage'],
      stat: (filePath) => ({
        mtimeMs: String(filePath).includes('1.0.4') ? 2 : 1
      })
    });

    expect(artifact).toContain('1.0.4.AppImage');
  });
});

describe('verifyLinuxPackage', () => {
  it('requires the desktop launcher without Chromium sandbox overrides', () => {
    expect(getLinuxSmokeTestArgs('dist/cosmo.AppImage')).toEqual(['-a', 'dist/cosmo.AppImage']);
    expect(() => verifyDesktopEntry('[Desktop Entry]\nExec=AppRun %U\n')).not.toThrow();
    expect(() => verifyDesktopEntry('[Desktop Entry]\nExec=AppRun --no-sandbox %U\n')).toThrow(
      'desktop launcher'
    );
    expect(() => verifyDesktopEntry('[Desktop Entry]')).toThrow('desktop launcher');
  });

  const fakeFile = {
    platform: 'linux' as const,
    getArtifact: () => 'dist/cosmo.AppImage',
    pathExists: () => true,
    verifyLauncher: vi.fn(),
    timeoutMs: 1000
  };

  it('tests mounted and extracted launch with independent profiles and readiness proof', async () => {
    const spawnProcess = vi.fn(
      (
        _command: string,
        _args: string[],
        options: import('../../scripts/verify-smoke.mjs').SmokeOptions
      ) => {
        const child = new ChildProcess();
        writeFileSync(
          join(options.env.COSMO_SMOKE_PROFILE, 'verified.json'),
          JSON.stringify({ ok: true })
        );
        queueMicrotask(() => child.emit('close', 0, null));
        return child;
      }
    );
    await verifyLinuxPackage({
      ...fakeFile,
      env: { APPIMAGE_EXTRACT_AND_RUN: '1', ELECTRON_DISABLE_SANDBOX: '1' },
      spawnProcess
    });
    expect(fakeFile.verifyLauncher).toHaveBeenCalledWith('dist/cosmo.AppImage');
    expect(spawnProcess).toHaveBeenCalledTimes(2);
    const [first, second] = spawnProcess.mock.calls;
    for (const [command, args, { env }] of [first, second]) {
      expect(command).toBe('xvfb-run');
      expect(args).toEqual([
        '-a',
        'dist/cosmo.AppImage',
        '--user-data-dir=' + env.COSMO_SMOKE_PROFILE
      ]);
      expect(env.COSMO_SMOKE_TEST).toBe('1');
      expect(env.APPIMAGE_SILENT_INSTALL).toBe('1');
      expect(env.ELECTRON_DISABLE_SANDBOX).toBeUndefined();
    }
    expect(first[2].env.APPIMAGE_EXTRACT_AND_RUN).toBeUndefined();
    expect(second[2].env.APPIMAGE_EXTRACT_AND_RUN).toBe('1');
    expect(first[2].env.COSMO_SMOKE_PROFILE).not.toBe(second[2].env.COSMO_SMOKE_PROFILE);
  });
  it('fails before launching if the desktop entry is unsafe', async () => {
    const spawnProcess = vi.fn();
    await expect(
      verifyLinuxPackage({
        ...fakeFile,
        spawnProcess,
        verifyLauncher: () => verifyDesktopEntry('Exec=AppRun --no-sandbox %U')
      })
    ).rejects.toThrow('desktop launcher');
    expect(spawnProcess).not.toHaveBeenCalled();
  });
  it.each([
    [1, 'code 1'],
    [0, 'readiness proof']
  ] as const)('rejects missing proof or failure, code %i', async (code, expected) => {
    const spawnProcess = vi.fn(() => {
      const child = new ChildProcess();
      queueMicrotask(() => child.emit('close', code, null));
      return child;
    });
    await expect(verifyLinuxPackage({ ...fakeFile, spawnProcess })).rejects.toThrow(expected);
    expect(spawnProcess).toHaveBeenCalledTimes(1);
  });
  it('fails outside Linux', async () => {
    await expect(verifyLinuxPackage({ platform: 'win32' })).rejects.toThrow('must run on Linux');
  });
});
