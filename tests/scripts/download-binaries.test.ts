import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  copyArchiveNotices,
  expectedDigests,
  fileDigest,
  getArchiveExtractionInvocation,
  isArchiveSignatureValid,
  isCachedBinary,
  platforms,
  sourceFor,
  verifyDigest,
  resolveRequestedPlatforms
} from '../../scripts/download-binaries.mjs';

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'cosmo-binary-test-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('isCachedBinary', () => {
  it('refreshes existing binaries when their download URL changes or metadata is missing', () => {
    const binary = join(temporaryDirectory(), 'yt-dlp.exe');
    writeFileSync(binary, 'old binary');

    expect(isCachedBinary(binary, 'https://example.com/new', {})).toBe(false);
    expect(
      isCachedBinary(binary, 'https://example.com/new', {
        'yt-dlp.exe': 'https://example.com/old'
      })
    ).toBe(false);
  });

  it('reuses a verified extraction and refreshes altered bytes, old receipts or a forced download', () => {
    const binary = join(temporaryDirectory(), 'ffmpeg');
    const { url, archiveName } = platforms['linux-x64'].ffmpeg[0];
    writeFileSync(binary, 'binary');
    const receipt = {
      url,
      archive: archiveName,
      inputSha256: expectedDigests(url).sha256,
      executableSha256: fileDigest(binary)
    };
    expect(isCachedBinary(binary, url, { ffmpeg: receipt })).toBe(true);
    expect(isCachedBinary(binary, url, { ffmpeg: receipt }, true)).toBe(false);
    expect(isCachedBinary(binary, url, { ffmpeg: url })).toBe(false);
    expect(
      isCachedBinary(binary, url, { ffmpeg: { ...receipt, inputSha256: 'a'.repeat(64) } })
    ).toBe(false);
    writeFileSync(binary, 'modified');
    expect(isCachedBinary(binary, url, { ffmpeg: receipt })).toBe(false);
  });

  it('refreshes missing or empty files even when the URL is recorded', () => {
    const binary = join(temporaryDirectory(), 'deno');
    const url = 'https://example.com/deno.zip';

    expect(isCachedBinary(binary, url, { deno: url })).toBe(false);
    writeFileSync(binary, '');
    expect(isCachedBinary(binary, url, { deno: url })).toBe(false);
  });
});

describe('binary provenance', () => {
  it('pins every declared input and rejects unknown archive identities', () => {
    for (const [platform, tools] of Object.entries(platforms)) {
      for (const asset of [tools.ytDlp, tools.deno, ...tools.ffmpeg]) {
        expect(asset.url).not.toContain('/latest/');
        const pins = expectedDigests(asset.url);
        expect(pins.sha256).toMatch(/^[0-9a-f]{64}$/);
        const tool = ('output' in asset ? asset.output : asset.binary).replace(/\.exe$/, '');
        expect(sourceFor(tool, platform)).toMatchObject({
          source: expect.stringMatching(/^https:/),
          license: expect.any(String),
          version: expect.any(String)
        });
      }
    }
    expect(() => expectedDigests('https://example.com/missing')).toThrow(
      'Missing reviewed SHA-256'
    );
  });

  it('checks archive bytes against a known SHA-256 and fails closed on missing or changed content', () => {
    const file = join(temporaryDirectory(), 'sample.zip');
    writeFileSync(file, 'abc');
    const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(() => verifyDigest(file, digest)).not.toThrow();
    expect(() => verifyDigest(file, undefined)).toThrow('SHA-256 mismatch');
    writeFileSync(file, 'abd');
    expect(() => verifyDigest(file, digest)).toThrow('SHA-256 mismatch');
  });

  it('pins both the Apple Silicon transport archives and the original vendor executables', () => {
    const platform = 'darwin-arm64';
    for (const { url, binary } of platforms[platform].ffmpeg) {
      const pin = expectedDigests(url);
      expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(pin.executableSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(pin.sha256).not.toBe(pin.executableSha256);
      expect(sourceFor(binary, platform).build).toBe('https://www.osxexperts.net');
      expect(new URL(url).hostname).toBe('github.com');
    }
  });

  it('requires the reviewed executable digest for direct and Apple Silicon archives', () => {
    const file = join(temporaryDirectory(), 'fixture');
    writeFileSync(file, 'changed executable');
    const mac = platforms['darwin-arm64'];
    for (const asset of [mac.ytDlp, ...mac.ffmpeg]) {
      const { url } = asset;
      const receipt = {
        url,
        archive: 'archiveName' in asset ? asset.archiveName : undefined,
        inputSha256: expectedDigests(url).sha256,
        executableSha256: fileDigest(file)
      };
      expect(isCachedBinary(file, url, { fixture: receipt })).toBe(false);
      expect(isCachedBinary(file, url, { fixture: { ...receipt, archive: 'obsolete.zip' } })).toBe(
        false
      );
    }
  });
});

describe('copyArchiveNotices', () => {
  it('retains nested provider notices without copying binaries or unrelated documentation', () => {
    const directory = temporaryDirectory();
    const archive = join(directory, 'archive');
    const destination = join(directory, 'notices');
    mkdirSync(join(archive, 'build', 'doc'), { recursive: true });
    writeFileSync(join(archive, 'build', 'LICENSE.txt'), 'provider license');
    writeFileSync(join(archive, 'build', 'doc', 'COPYING.GPLv3'), 'GPL license');
    writeFileSync(join(archive, 'build', 'README.txt'), 'build configuration');
    writeFileSync(join(archive, 'build', 'ffmpeg'), 'binary');
    writeFileSync(join(archive, 'build', 'doc', 'manual.html'), 'manual');

    copyArchiveNotices(archive, destination);

    expect(readFileSync(join(destination, 'build', 'LICENSE.txt'), 'utf8')).toBe(
      'provider license'
    );
    expect(readFileSync(join(destination, 'build', 'doc', 'COPYING.GPLv3'), 'utf8')).toBe(
      'GPL license'
    );
    expect(readFileSync(join(destination, 'build', 'README.txt'), 'utf8')).toBe(
      'build configuration'
    );
    expect(existsSync(join(destination, 'build', 'ffmpeg'))).toBe(false);
    expect(existsSync(join(destination, 'build', 'doc', 'manual.html'))).toBe(false);
  });
});

describe('isArchiveSignatureValid', () => {
  it('recognizes XZ and ZIP archive signatures', () => {
    expect(
      isArchiveSignatureValid('ffmpeg.tar.xz', Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]))
    ).toBe(true);
    expect(isArchiveSignatureValid('deno.zip', Buffer.from('504b0304', 'hex'))).toBe(true);
  });

  it('rejects HTML error responses saved as archives', () => {
    expect(isArchiveSignatureValid('ffmpeg.tar.xz', Buffer.from('<html>'))).toBe(false);
    expect(isArchiveSignatureValid('deno.zip', Buffer.from('<html>'))).toBe(false);
  });
});

describe('getArchiveExtractionInvocation', () => {
  it('extracts Windows ZIPs without loading the host PowerShell archive module', () => {
    const invocation = getArchiveExtractionInvocation('C:\\tmp\\deno.zip', 'C:\\tmp\\out', 'win32');

    expect(invocation.command).toBe('powershell.exe');
    expect(invocation.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
    expect(invocation.args[3]).toContain(
      '[IO.Compression.ZipFile]::ExtractToDirectory($env:COSMO_ARCHIVE_PATH, $env:COSMO_DEST_DIR)'
    );
    expect(invocation.env).toMatchObject({
      COSMO_ARCHIVE_PATH: 'C:\\tmp\\deno.zip',
      COSMO_DEST_DIR: 'C:\\tmp\\out'
    });
    expect(invocation.errorTool).toBe('.NET ZipFile');
  });

  it('uses unzip for zip extraction on Linux', () => {
    const invocation = getArchiveExtractionInvocation('/tmp/deno.zip', '/tmp/out', 'linux');

    expect(invocation.command).toBe('unzip');
    expect(invocation.args).toEqual(['-q', '-o', '/tmp/deno.zip', '-d', '/tmp/out']);
    expect(invocation.errorTool).toBe('unzip');
  });

  it('uses tar for tarball extraction', () => {
    const invocation = getArchiveExtractionInvocation(
      '/tmp/ffmpeg-release-amd64-static.tar.xz',
      '/tmp/out',
      'linux'
    );

    expect(invocation.command).toBe('tar');
    expect(invocation.args).toEqual([
      '-xf',
      '/tmp/ffmpeg-release-amd64-static.tar.xz',
      '-C',
      '/tmp/out'
    ]);
    expect(invocation.errorTool).toBe('tar');
  });
});

describe('resolveRequestedPlatforms', () => {
  it('uses the current runtime platform by default', () => {
    expect(resolveRequestedPlatforms([])).toEqual([`${process.platform}-${process.arch}`]);
  });

  it('returns all known platform keys for --all', () => {
    expect(resolveRequestedPlatforms(['--all'])).toEqual(
      expect.arrayContaining(['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64'])
    );
  });

  it('supports repeated explicit --platform arguments', () => {
    expect(
      resolveRequestedPlatforms(['--platform', 'darwin-x64', '--platform', 'darwin-arm64'])
    ).toEqual(['darwin-x64', 'darwin-arm64']);
  });

  it('supports inline --platform=value arguments', () => {
    expect(resolveRequestedPlatforms(['--platform=darwin-arm64'])).toEqual(['darwin-arm64']);
  });
});
