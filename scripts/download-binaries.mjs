/* eslint-disable @typescript-eslint/explicit-function-return-type */
import {
  copyFileSync,
  closeSync,
  createWriteStream,
  existsSync,
  openSync,
  mkdirSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  lstatSync,
  writeFileSync
} from 'node:fs';
import { chmod, mkdtemp } from 'node:fs/promises';
import { get } from 'node:https';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const resourcesDir = join(root, 'resources', 'bin');

const {
  ytDlp: YTDLP_VERSION,
  deno: DENO_VERSION,
  ffmpeg: FFMPEG_VERSION,
  linuxFFmpeg: LINUX_FFMPEG_BRANCH
} = JSON.parse(readFileSync(join(root, 'src', 'shared', 'binaryVersions.json'), 'utf8'));
const DOWNLOAD_TIMEOUT_MS = 60_000;
const DOWNLOAD_ATTEMPTS = 3;
const MAX_REDIRECTS = 10;

const ytdlpBase = `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}`;
const denoBase = `https://github.com/denoland/deno/releases/download/v${DENO_VERSION}`;
const gyanArchiveName = `ffmpeg-${FFMPEG_VERSION}-essentials_build.zip`;
const gyanReleaseEssentials = `https://github.com/GyanD/codexffmpeg/releases/download/${FFMPEG_VERSION}/${gyanArchiveName}`;
const linuxFfmpegBase =
  'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-30-12-43';
const evermeetBase = 'https://evermeet.cx/ffmpeg';
const osxExpertsBase = 'https://www.osxexperts.net';
const osxExpertsMirror =
  'https://github.com/f8924919/yt-gui/releases/download/bin-ffmpeg-mac-arm64-9.1-b7f34412';

export const platforms = {
  'win32-x64': {
    ytDlp: { url: `${ytdlpBase}/yt-dlp.exe`, output: 'yt-dlp.exe' },
    deno: {
      url: `${denoBase}/deno-x86_64-pc-windows-msvc.zip`,
      archiveName: 'deno-x86_64-pc-windows-msvc.zip',
      output: 'deno.exe',
      binary: 'deno.exe'
    },
    ffmpeg: [
      {
        url: gyanReleaseEssentials,
        archiveName: gyanArchiveName,
        binary: 'ffmpeg.exe',
        sourcePath: 'bin/ffmpeg.exe'
      },
      {
        url: gyanReleaseEssentials,
        archiveName: gyanArchiveName,
        binary: 'ffprobe.exe',
        sourcePath: 'bin/ffprobe.exe'
      }
    ]
  },
  'win32-arm64': {
    ytDlp: { url: `${ytdlpBase}/yt-dlp.exe`, output: 'yt-dlp.exe' },
    deno: {
      url: `${denoBase}/deno-aarch64-pc-windows-msvc.zip`,
      archiveName: 'deno-aarch64-pc-windows-msvc.zip',
      output: 'deno.exe',
      binary: 'deno.exe'
    },
    ffmpeg: [
      {
        url: gyanReleaseEssentials,
        archiveName: gyanArchiveName,
        binary: 'ffmpeg.exe',
        sourcePath: 'bin/ffmpeg.exe'
      },
      {
        url: gyanReleaseEssentials,
        archiveName: gyanArchiveName,
        binary: 'ffprobe.exe',
        sourcePath: 'bin/ffprobe.exe'
      }
    ]
  },
  'linux-x64': {
    ytDlp: { url: `${ytdlpBase}/yt-dlp_linux`, output: 'yt-dlp' },
    deno: {
      url: `${denoBase}/deno-x86_64-unknown-linux-gnu.zip`,
      archiveName: 'deno-x86_64-unknown-linux-gnu.zip',
      output: 'deno',
      binary: 'deno'
    },
    ffmpeg: [
      {
        url: `${linuxFfmpegBase}/ffmpeg-n${LINUX_FFMPEG_BRANCH}-69-g8cae55430e-linux64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        archiveName: `ffmpeg-linux64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        binary: 'ffmpeg',
        sourcePath: 'bin/ffmpeg'
      },
      {
        url: `${linuxFfmpegBase}/ffmpeg-n${LINUX_FFMPEG_BRANCH}-69-g8cae55430e-linux64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        archiveName: `ffmpeg-linux64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        binary: 'ffprobe',
        sourcePath: 'bin/ffprobe'
      }
    ]
  },
  'linux-arm64': {
    ytDlp: { url: `${ytdlpBase}/yt-dlp_linux_aarch64`, output: 'yt-dlp' },
    deno: {
      url: `${denoBase}/deno-aarch64-unknown-linux-gnu.zip`,
      archiveName: 'deno-aarch64-unknown-linux-gnu.zip',
      output: 'deno',
      binary: 'deno'
    },
    ffmpeg: [
      {
        url: `${linuxFfmpegBase}/ffmpeg-n${LINUX_FFMPEG_BRANCH}-69-g8cae55430e-linuxarm64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        archiveName: `ffmpeg-linuxarm64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        binary: 'ffmpeg',
        sourcePath: 'bin/ffmpeg'
      },
      {
        url: `${linuxFfmpegBase}/ffmpeg-n${LINUX_FFMPEG_BRANCH}-69-g8cae55430e-linuxarm64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        archiveName: `ffmpeg-linuxarm64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        binary: 'ffprobe',
        sourcePath: 'bin/ffprobe'
      }
    ]
  },
  'darwin-x64': {
    ytDlp: { url: `${ytdlpBase}/yt-dlp_macos`, output: 'yt-dlp' },
    deno: {
      url: `${denoBase}/deno-x86_64-apple-darwin.zip`,
      archiveName: 'deno-x86_64-apple-darwin.zip',
      output: 'deno',
      binary: 'deno'
    },
    ffmpeg: [
      {
        url: `${evermeetBase}/ffmpeg-${FFMPEG_VERSION}.zip`,
        archiveName: `ffmpeg-${FFMPEG_VERSION}-macos-x64.zip`,
        binary: 'ffmpeg'
      },
      {
        url: `${evermeetBase}/ffprobe-${FFMPEG_VERSION}.zip`,
        archiveName: `ffprobe-${FFMPEG_VERSION}-macos-x64.zip`,
        binary: 'ffprobe'
      }
    ]
  },
  'darwin-arm64': {
    ytDlp: { url: `${ytdlpBase}/yt-dlp_macos`, output: 'yt-dlp' },
    deno: {
      url: `${denoBase}/deno-aarch64-apple-darwin.zip`,
      archiveName: 'deno-aarch64-apple-darwin.zip',
      output: 'deno',
      binary: 'deno'
    },
    ffmpeg: [
      {
        url: `${osxExpertsMirror}/ffmpeg91arm.zip`,
        archiveName: 'ffmpeg91arm.zip',
        binary: 'ffmpeg'
      },
      {
        url: `${osxExpertsMirror}/ffprobe91arm.zip`,
        archiveName: 'ffprobe91arm.zip',
        binary: 'ffprobe'
      }
    ]
  }
};

const digests = JSON.parse(readFileSync(join(root, 'scripts', 'binary-digests.json'), 'utf8'));
const digestPattern = /^[a-f0-9]{64}$/;

export function expectedDigests(url) {
  const pins = digests[url];
  if (
    !digestPattern.test(pins?.sha256) ||
    (pins.executableSha256 !== undefined && !digestPattern.test(pins.executableSha256))
  ) {
    throw new Error(
      'Missing reviewed SHA-256 for ' + url + '. Update scripts/binary-digests.json.'
    );
  }
  return pins;
}

export function fileDigest(filePath) {
  const stat = lstatSync(filePath);
  if (!stat.isFile() || !stat.size) throw new Error('Expected a nonempty regular file.');
  const descriptor = openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    const hash = createHash('sha256');
    let count;
    while ((count = readSync(descriptor, buffer, 0, buffer.length, null)) > 0)
      hash.update(buffer.subarray(0, count));
    return hash.digest('hex');
  } finally {
    closeSync(descriptor);
  }
}

export function verifyDigest(filePath, expected) {
  if (!digestPattern.test(expected) || fileDigest(filePath) !== expected)
    throw new Error('SHA-256 mismatch for ' + basename(filePath));
}

// Local cache metadata is a receipt for an earlier verified extraction. CI always
// starts from the reviewed input digests instead of trusting a previous receipt.
export function isCachedBinary(filePath, url, cachedDownloads, force = false) {
  const receipt = cachedDownloads[basename(filePath)];
  if (force || !receipt || receipt.url !== url || !existsSync(filePath)) return false;
  const pins = expectedDigests(url);
  if (receipt.inputSha256 !== pins.sha256 || !digestPattern.test(receipt.executableSha256))
    return false;
  // Only a reviewed archive may use an extraction receipt. A direct download
  // must always match the published input bytes, regardless of cached fields.
  const archive = /\.(?:zip|tar\.xz)$/.test(url);
  if (archive !== Boolean(receipt.archive)) return false;
  const expected = pins.executableSha256 ?? (archive ? receipt.executableSha256 : pins.sha256);
  if (receipt.executableSha256 !== expected) return false;
  try {
    verifyDigest(filePath, expected);
    return true;
  } catch {
    return false;
  }
}

function readDownloadCache(cachePath) {
  try {
    const cache = JSON.parse(readFileSync(cachePath, 'utf8'));
    return cache && typeof cache === 'object' && !Array.isArray(cache) ? cache : {};
  } catch {
    return {};
  }
}

export function isArchiveNotice(name) {
  return /^(licen[cs]e|copying|notice|authors|copyright|readme)([._-]|$)/i.test(name);
}

export function copyArchiveNotices(directory, destination, relativePath = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const source = join(directory, entry.name);
    const entryRelativePath = join(relativePath, entry.name);
    if (entry.isDirectory()) {
      copyArchiveNotices(source, destination, entryRelativePath);
    } else if (entry.isFile() && isArchiveNotice(entry.name)) {
      const target = join(destination, entryRelativePath);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, target);
    }
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function downloadOnce(url, destination, redirectsRemaining = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    mkdirSync(dirname(destination), { recursive: true });
    const request = get(url, (response) => {
      if (
        response.statusCode &&
        response.statusCode >= 300 &&
        response.statusCode < 400 &&
        response.headers.location
      ) {
        response.resume();
        if (redirectsRemaining === 0) {
          reject(new Error(`Too many redirects downloading ${new URL(url).origin}`));
          return;
        }
        const target = new URL(response.headers.location, url);
        if (target.protocol !== 'https:' || target.username || target.password) {
          reject(new Error('Refusing insecure artifact redirect.'));
          return;
        }
        const redirectUrl = target.href;
        downloadOnce(redirectUrl, destination, redirectsRemaining - 1).then(resolve, reject);
        return;
      }

      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`Failed to download ${new URL(url).origin}: HTTP ${response.statusCode}`));
        return;
      }

      pipeline(response, createWriteStream(destination)).then(resolve, reject);
    });

    request.setTimeout(DOWNLOAD_TIMEOUT_MS, () => {
      request.destroy(
        new Error(
          `Timed out downloading ${new URL(url).origin} after ${DOWNLOAD_TIMEOUT_MS / 1000} seconds.`
        )
      );
    });
    request.on('error', reject);
  });
}

export function isArchiveSignatureValid(archiveName, header) {
  const lowerName = archiveName.toLowerCase();
  if (lowerName.endsWith('.tar.xz') || lowerName.endsWith('.xz')) {
    return Buffer.from(header)
      .subarray(0, 6)
      .equals(Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]));
  }
  if (lowerName.endsWith('.zip')) {
    const signature = Buffer.from(header).subarray(0, 4).toString('hex');
    return signature === '504b0304' || signature === '504b0506' || signature === '504b0708';
  }
  return true;
}

function validateArchive(archivePath) {
  const header = Buffer.alloc(6);
  const descriptor = openSync(archivePath, 'r');
  let bytesRead;
  try {
    bytesRead = readSync(descriptor, header, 0, header.length, 0);
  } finally {
    closeSync(descriptor);
  }

  if (!isArchiveSignatureValid(archivePath, header.subarray(0, bytesRead))) {
    throw new Error(
      `Downloaded ${basename(archivePath)} is not a valid ${archivePath.toLowerCase().endsWith('.zip') ? 'ZIP' : 'XZ'} archive`
    );
  }
}

async function download(url, destination, validate = null) {
  let lastError;
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
    rmSync(destination, { force: true });
    try {
      await downloadOnce(url, destination);
      validate?.(destination);
      return;
    } catch (error) {
      lastError = error;
      rmSync(destination, { force: true });
      if (attempt < DOWNLOAD_ATTEMPTS) {
        console.warn(
          `Download attempt ${attempt}/${DOWNLOAD_ATTEMPTS} failed for ${url}: ${error instanceof Error ? error.message : String(error)}. Retrying...`
        );
        await wait(attempt * 1_000);
      }
    }
  }
  throw new Error(
    `Failed to download ${url} after ${DOWNLOAD_ATTEMPTS} attempts: ${lastError instanceof Error ? lastError.message : String(lastError)}`
  );
}

function normalizeArchivePath(value) {
  return value.replaceAll('\\', '/').replace(/^\/+/, '');
}

function findBinary(directory, binaryName, sourcePath) {
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      const found = findBinary(entryPath, binaryName, sourcePath);
      if (found) return found;
    }

    const normalizedEntryPath = normalizeArchivePath(entryPath);
    const normalizedSourcePath = sourcePath ? normalizeArchivePath(sourcePath) : null;
    const sourcePathMatches =
      normalizedSourcePath &&
      (normalizedEntryPath.endsWith(`/${normalizedSourcePath}`) ||
        normalizedEntryPath.endsWith(normalizedSourcePath));

    if (entry.isFile() && (sourcePathMatches || entry.name === binaryName)) {
      return entryPath;
    }
  }

  return null;
}

function moveFile(source, destination) {
  mkdirSync(dirname(destination), { recursive: true });

  try {
    renameSync(source, destination);
  } catch (error) {
    if (error && error.code === 'EXDEV') {
      copyFileSync(source, destination);
      rmSync(source, { force: true });
      return;
    }

    throw error;
  }
}

/**
 * On Windows, some `tar` builds mis-parse paths like `C:\...` ("Cannot connect to C: resolve failed").
 * Windows PowerShell can inherit an incompatible PowerShell 7 archive module on CI.
 * Use the two-argument .NET API directly. Each extraction has a fresh directory.
 */
export function getArchiveExtractionInvocation(archivePath, destDir, platform = process.platform) {
  const isZip = archivePath.toLowerCase().endsWith('.zip');

  if (platform === 'win32' && isZip) {
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        [
          "$ErrorActionPreference = 'Stop'",
          'Add-Type -AssemblyName System.IO.Compression.FileSystem',
          '[IO.Compression.ZipFile]::ExtractToDirectory($env:COSMO_ARCHIVE_PATH, $env:COSMO_DEST_DIR)'
        ].join('; ')
      ],
      env: {
        ...process.env,
        COSMO_ARCHIVE_PATH: archivePath,
        COSMO_DEST_DIR: destDir
      },
      errorTool: '.NET ZipFile'
    };
  }

  if (isZip) {
    return {
      command: 'unzip',
      args: ['-q', '-o', archivePath, '-d', destDir],
      errorTool: 'unzip'
    };
  }

  return {
    command: 'tar',
    args: ['-xf', pathForSystemTar(archivePath), '-C', pathForSystemTar(destDir)],
    errorTool: 'tar'
  };
}

export function resolveRequestedPlatforms(args = process.argv.slice(2)) {
  const requestedPlatforms = [];

  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (value === '--all') {
      return Object.keys(platforms);
    }

    if (value === '--platform') {
      const platformKey = args[index + 1];
      if (!platformKey) {
        throw new Error('Expected a platform key after --platform.');
      }
      requestedPlatforms.push(platformKey);
      index += 1;
      continue;
    }

    if (value.startsWith('--platform=')) {
      const platformKey = value.slice('--platform='.length).trim();
      if (!platformKey) {
        throw new Error('Expected a platform key after --platform=');
      }
      requestedPlatforms.push(platformKey);
    }
  }

  if (requestedPlatforms.length > 0) {
    return requestedPlatforms;
  }

  return [`${process.platform}-${process.arch}`];
}

function pathForSystemTar(absolutePath) {
  // Avoid Windows drive-letter parsing bugs in some tar/libarchive builds.
  if (process.platform === 'win32') {
    return absolutePath.replaceAll('\\', '/');
  }
  return absolutePath;
}

// The mirror ZIP is already verified. Extract only the expected member and
// check it against the original OSXExperts executable digest before installation.
function extractSingleMember(archivePath, tempDir, binary) {
  if (process.platform !== 'win32') {
    return spawnSync('unzip', ['-q', '-j', archivePath, binary, '-d', tempDir], {
      stdio: 'inherit'
    });
  }
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '$zip = [IO.Compression.ZipFile]::OpenRead($env:COSMO_ARCHIVE_PATH)',
    'try { [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($env:COSMO_BINARY), $env:COSMO_TARGET) } finally { $zip.Dispose() }'
  ].join('; ');
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: 'inherit',
    windowsHide: true,
    env: {
      ...process.env,
      COSMO_ARCHIVE_PATH: archivePath,
      COSMO_TARGET: join(tempDir, binary),
      COSMO_BINARY: binary
    }
  });
}

async function extractArchive(archivePath, asset, destination, noticesDir) {
  const tempDir = await mkdtemp(join(tmpdir(), 'cosmo-bin-'));
  const { binary, sourcePath, url } = asset;
  try {
    const pins = expectedDigests(url);
    const invocation = getArchiveExtractionInvocation(archivePath, tempDir);
    const result = pins.executableSha256
      ? extractSingleMember(archivePath, tempDir, binary)
      : spawnSync(invocation.command, invocation.args, {
          stdio: 'inherit',
          env: invocation.env,
          windowsHide: true
        });
    if (result.status !== 0)
      throw new Error(
        'Failed to extract ' + basename(archivePath) + '. Check the archive tool and file.'
      );
    const binaryPath = findBinary(tempDir, binary, sourcePath);
    if (!binaryPath)
      throw new Error('Could not find ' + binary + ' inside ' + basename(archivePath));
    if (pins.executableSha256) verifyDigest(binaryPath, pins.executableSha256);
    copyArchiveNotices(tempDir, noticesDir);
    moveFile(binaryPath, destination);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function writeRecord(file, contents) {
  const temporary = file + '.tmp';
  writeFileSync(temporary, JSON.stringify(contents, null, 2) + '\n');
  renameSync(temporary, file);
}

export function sourceFor(tool, platformKey) {
  switch (tool) {
    case 'yt-dlp':
      return {
        version: YTDLP_VERSION,
        license: 'GPL-3.0-or-later',
        source: 'https://github.com/yt-dlp/yt-dlp/tree/' + YTDLP_VERSION
      };
    case 'deno':
      return {
        version: DENO_VERSION,
        license: 'MIT and bundled notices',
        source: 'https://github.com/denoland/deno/tree/v' + DENO_VERSION
      };
    default:
      if (platformKey.startsWith('linux-'))
        return {
          version: LINUX_FFMPEG_BRANCH + '-69-g8cae55430e',
          license: 'GPL-enabled',
          source: 'https://github.com/FFmpeg/FFmpeg/tree/8cae55430ea92043a11c43772bb6b8c47d2a6fde',
          build:
            'https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/f9657781b2b015692f7de1cbb54cb5a8301eb323'
        };
      return {
        version: FFMPEG_VERSION,
        license: 'GPL-enabled',
        source: 'https://github.com/FFmpeg/FFmpeg/tree/n' + FFMPEG_VERSION,
        build: platformKey.startsWith('win32-')
          ? 'https://github.com/GyanD/codexffmpeg/releases/tag/' + FFMPEG_VERSION
          : platformKey === 'darwin-arm64'
            ? osxExpertsBase
            : evermeetBase + '/'
      };
  }
}

async function downloadPlatform(platformKey, force) {
  if (!Object.hasOwn(platforms, platformKey))
    throw new Error('No binary manifest exists for ' + platformKey + '.');
  const manifest = platforms[platformKey];
  const assets = [manifest.ytDlp, manifest.deno, ...manifest.ffmpeg];
  for (const asset of assets) expectedDigests(asset.url);
  const targetDir = join(resourcesDir, platformKey);
  mkdirSync(targetDir, { recursive: true });
  const cachePath = join(targetDir, '.downloads.json');
  const cachedDownloads = readDownloadCache(cachePath);
  const archives = new Map();
  const files = {};
  try {
    for (const asset of assets) {
      const output = asset.output ?? asset.binary;
      const destination = join(targetDir, output);
      const { url, archiveName } = asset;
      const { sha256 } = expectedDigests(url);
      const tool = output.replace(/\.exe$/, '');
      const reusable = isCachedBinary(destination, url, cachedDownloads, force);
      if (!reusable) {
        console.log('Downloading ' + output + ' for ' + platformKey);
        const temporary = destination + '.download';
        try {
          if (archiveName) {
            const archivePath = join(targetDir, archiveName);
            if (!archives.has(url)) {
              archives.set(url, archivePath);
              await download(url, archivePath, (path) => {
                verifyDigest(path, sha256);
                validateArchive(path);
              });
            }
            await extractArchive(
              archivePath,
              asset,
              temporary,
              join(targetDir, 'licenses', tool === 'deno' ? 'deno' : 'ffmpeg')
            );
          } else {
            await download(url, temporary, (path) => verifyDigest(path, sha256));
          }
          const executableSha256 = fileDigest(temporary);
          await chmod(temporary, 0o755);
          renameSync(temporary, destination);
          cachedDownloads[output] = {
            url,
            archive: archiveName,
            inputSha256: sha256,
            executableSha256
          };
          writeRecord(cachePath, cachedDownloads);
        } finally {
          rmSync(temporary, { force: true });
        }
      } else {
        console.log('Using verified ' + output + ' for ' + platformKey);
        await chmod(destination, 0o755);
      }
      files[output] = {
        ...sourceFor(tool, platformKey),
        url,
        archive: archiveName,
        inputSha256: sha256,
        executableSha256: cachedDownloads[output].executableSha256
      };
    }
    writeRecord(join(targetDir, 'binary-provenance.json'), {
      platform: platformKey,
      digestAlgorithm: 'SHA-256',
      stage: 'before platform signing',
      files
    });
  } finally {
    for (const archivePath of archives.values()) rmSync(archivePath, { force: true });
  }
}

export async function downloadRequestedPlatforms(args = process.argv.slice(2)) {
  const requestedPlatforms = resolveRequestedPlatforms(args);

  for (const platformKey of requestedPlatforms) {
    await downloadPlatform(platformKey, args.includes('--force') || process.env.CI === 'true');
  }
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  downloadRequestedPlatforms()
    .then(() => {
      console.log('Binary download complete.');
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
