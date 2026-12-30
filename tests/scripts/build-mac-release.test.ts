import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join, relative } from 'path';
import { tmpdir } from 'os';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  getMacDirBuildInvocation,
  getMacPackageInvocation,
  getMacUpdateManifestName,
  parseMacReleaseArgs,
  runMacReleaseBuild
} from '../../scripts/build-mac-release.mjs';

describe('getMacDirBuildInvocation', () => {
  it('uses a --dir build for the requested architecture', () => {
    const invocation = getMacDirBuildInvocation('arm64');

    expect(invocation.command).toBe(process.execPath);
    expect(invocation.args).not.toContainEqual(expect.stringContaining('directories.output'));
    expect(invocation.args).toEqual(
      expect.arrayContaining(['--mac', '--dir', '--arm64', '--publish', 'never'])
    );
  });
});

describe('getMacPackageInvocation', () => {
  it('packages dmg and zip from a prepackaged app', () => {
    const invocation = getMacPackageInvocation({
      arch: 'x64',
      appPath: '/tmp/Cosmo Downloader.app'
    });

    expect(invocation.args).not.toContainEqual(expect.stringContaining('directories.output'));
    expect(invocation.args).toEqual(
      expect.arrayContaining([
        '--mac',
        'dmg',
        'zip',
        '--x64',
        '--publish',
        'never',
        '--prepackaged',
        '/tmp/Cosmo Downloader.app'
      ])
    );
  });
});

describe('runMacReleaseBuild', () => {
  it.each(['arm64', 'x64'] as const)(
    'uses one custom output directory for both %s stages',
    async (arch) => {
      const workspace = mkdtempSync(join(tmpdir(), 'cosmo-mac-release-'));
      onTestFinished(() => rmSync(workspace, { recursive: true, force: true }));
      const distDir = join(workspace, 'Mac Release');
      const options = parseMacReleaseArgs([
        '--arch',
        arch,
        '--dist-dir',
        relative(process.cwd(), distDir)
      ]);
      expect(options.distDir).toBe(distDir);
      const override = '--config.directories.output=' + distDir;
      const appDir = join(distDir, arch === 'arm64' ? 'mac-arm64' : 'mac');
      const appPath = join(appDir, 'Cosmo Downloader.app');

      const commandRunner = vi.fn(async (_command, args: string[]) => {
        expect(args).toContain(override);
        if (args.includes('--dir')) {
          mkdirSync(appDir, { recursive: true });
          writeFileSync(appPath, 'app');
        } else if (args.includes('--prepackaged')) {
          writeFileSync(join(distDir, 'latest-mac.yml'), 'version: 1.0.7');
        }
      });
      const notarizeApp = vi.fn(async () => {});
      const verifyPackage = vi.fn(async () => {});

      await runMacReleaseBuild({
        ...options,
        env: {},
        platform: 'darwin',
        commandRunner,
        notarizeApp,
        verifyPackage
      });

      expect(commandRunner).toHaveBeenNthCalledWith(
        1,
        process.execPath,
        expect.arrayContaining(['--mac', '--dir', '--' + arch, '--publish', 'never', override]),
        expect.any(Object)
      );
      expect(notarizeApp).toHaveBeenCalledWith(
        expect.objectContaining({
          appPath,
          platform: 'darwin'
        })
      );
      expect(commandRunner).toHaveBeenNthCalledWith(
        2,
        process.execPath,
        expect.arrayContaining(['dmg', 'zip', '--' + arch, '--prepackaged', appPath, override]),
        expect.any(Object)
      );
      expect(verifyPackage).toHaveBeenCalledWith(
        expect.objectContaining({
          arch,
          distDir,
          platform: 'darwin'
        })
      );
      const name = getMacUpdateManifestName(arch);
      expect(name).toBe('latest-' + arch + '-mac.yml');
      expect(readFileSync(join(distDir, name), 'utf8')).toBe('version: 1.0.7');
    }
  );
});
