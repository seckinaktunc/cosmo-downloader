import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  copyArchiveNotices,
  getArchiveExtractionInvocation,
  isArchiveSignatureValid,
  isCachedBinary,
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

  it('reuses a recorded binary and supports forcing a refresh of a rolling URL', () => {
    const binary = join(temporaryDirectory(), 'ffmpeg');
    const url = 'https://example.com/latest/ffmpeg';
    writeFileSync(binary, 'binary');

    expect(isCachedBinary(binary, url, { ffmpeg: url })).toBe(true);
    expect(isCachedBinary(binary, url, { ffmpeg: url }, true)).toBe(false);
  });

  it('refreshes missing or empty files even when the URL is recorded', () => {
    const binary = join(temporaryDirectory(), 'deno');
    const url = 'https://example.com/deno.zip';

    expect(isCachedBinary(binary, url, { deno: url })).toBe(false);
    writeFileSync(binary, '');
    expect(isCachedBinary(binary, url, { deno: url })).toBe(false);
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
  it('uses PowerShell for zip extraction on Windows', () => {
    const invocation = getArchiveExtractionInvocation('C:\\tmp\\deno.zip', 'C:\\tmp\\out', 'win32');

    expect(invocation.command).toBe('powershell.exe');
    expect(invocation.args).toEqual(
      expect.arrayContaining([
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Expand-Archive -LiteralPath $env:COSMO_ARCHIVE_PATH -DestinationPath $env:COSMO_DEST_DIR -Force'
      ])
    );
    expect(invocation.errorTool).toBe('PowerShell Expand-Archive');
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
