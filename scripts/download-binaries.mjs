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
  statSync,
  writeFileSync
} from 'node:fs';
import { chmod, mkdtemp } from 'node:fs/promises';
import { get } from 'node:https';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const resourcesDir = join(root, 'resources', 'bin');

const YTDLP_VERSION = '2026.10.26';
const DENO_VERSION = '2.9.8';
const FFMPEG_VERSION = '9.1';
// The Linux provider currently publishes release builds through the 9.0 branch.
const LINUX_FFMPEG_BRANCH = '9.0';
const DOWNLOAD_TIMEOUT_MS = 60_000;
const DOWNLOAD_ATTEMPTS = 3;
const MAX_REDIRECTS = 10;

const ytdlpBase = `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}`;
const denoBase = `https://github.com/denoland/deno/releases/download/v${DENO_VERSION}`;
const gyanArchiveName = `ffmpeg-${FFMPEG_VERSION}-essentials_build.zip`;
const gyanReleaseEssentials = `https://github.com/GyanD/codexffmpeg/releases/download/${FFMPEG_VERSION}/${gyanArchiveName}`;
const linuxFfmpegBase = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest';
const evermeetBase = 'https://evermeet.cx/ffmpeg';
const osxExpertsBase = 'https://www.osxexperts.net';

const platforms = {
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
        url: `${linuxFfmpegBase}/ffmpeg-n${LINUX_FFMPEG_BRANCH}-latest-linux64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        archiveName: `ffmpeg-linux64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        binary: 'ffmpeg',
        sourcePath: 'bin/ffmpeg'
      },
      {
        url: `${linuxFfmpegBase}/ffmpeg-n${LINUX_FFMPEG_BRANCH}-latest-linux64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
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
        url: `${linuxFfmpegBase}/ffmpeg-n${LINUX_FFMPEG_BRANCH}-latest-linuxarm64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        archiveName: `ffmpeg-linuxarm64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
        binary: 'ffmpeg',
        sourcePath: 'bin/ffmpeg'
      },
      {
        url: `${linuxFfmpegBase}/ffmpeg-n${LINUX_FFMPEG_BRANCH}-latest-linuxarm64-gpl-${LINUX_FFMPEG_BRANCH}.tar.xz`,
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
        url: `${osxExpertsBase}/ffmpeg91arm.zip`,
        archiveName: 'ffmpeg91arm.zip',
        binary: 'ffmpeg'
      },
      {
        url: `${osxExpertsBase}/ffprobe91arm.zip`,
        archiveName: 'ffprobe91arm.zip',
        binary: 'ffprobe'
      }
    ]
  }
};

function isExistingBinary(filePath) {
  return existsSync(filePath) && statSync(filePath).isFile() && statSync(filePath).size > 0;
}

export function isCachedBinary(filePath, url, cachedDownloads, force = false) {
  return !force && cachedDownloads[basename(filePath)] === url && isExistingBinary(filePath);
}

function readDownloadCache(cachePath) {
  try {
    const cache = JSON.parse(readFileSync(cachePath, 'utf8'));
    return cache && typeof cache === 'object' && !Array.isArray(cache) ? cache : {};
  } catch {
    return {};
  }
}

export function copyArchiveNotices(directory, destination, relativePath = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const source = join(directory, entry.name);
    const entryRelativePath = join(relativePath, entry.name);
    if (entry.isDirectory()) {
      copyArchiveNotices(source, destination, entryRelativePath);
    } else if (
      entry.isFile() &&
      /^(licen[cs]e|copying|notice|authors|copyright|readme)([._-]|$)/i.test(entry.name)
    ) {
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
          reject(new Error(`Too many redirects downloading ${url}`));
          return;
        }
        const redirectUrl = new URL(response.headers.location, url).toString();
        downloadOnce(redirectUrl, destination, redirectsRemaining - 1).then(resolve, reject);
        return;
      }

      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`Failed to download ${url}: HTTP ${response.statusCode}`));
        return;
      }

      pipeline(response, createWriteStream(destination)).then(resolve, reject);
    });

    request.setTimeout(DOWNLOAD_TIMEOUT_MS, () => {
      request.destroy(
        new Error(`Timed out downloading ${url} after ${DOWNLOAD_TIMEOUT_MS / 1000} seconds.`)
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
 * PowerShell's Expand-Archive is reliable for .zip without extra tools.
 */
function extractZipWindows(archivePath, destDir) {
  return spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Expand-Archive -LiteralPath $env:COSMO_ARCHIVE_PATH -DestinationPath $env:COSMO_DEST_DIR -Force'
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        COSMO_ARCHIVE_PATH: archivePath,
        COSMO_DEST_DIR: destDir
      }
    }
  );
}

export function getArchiveExtractionInvocation(archivePath, destDir, platform = process.platform) {
  const isZip = archivePath.toLowerCase().endsWith('.zip');

  if (platform === 'win32' && isZip) {
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Expand-Archive -LiteralPath $env:COSMO_ARCHIVE_PATH -DestinationPath $env:COSMO_DEST_DIR -Force'
      ],
      env: {
        ...process.env,
        COSMO_ARCHIVE_PATH: archivePath,
        COSMO_DEST_DIR: destDir
      },
      errorTool: 'PowerShell Expand-Archive'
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

async function extractArchive(archivePath, binaryName, destination, sourcePath, noticesDir) {
  const tempDir = await mkdtemp(join(tmpdir(), 'cosmo-bin-'));
  const invocation = getArchiveExtractionInvocation(archivePath, tempDir);
  const result =
    invocation.command === 'powershell.exe'
      ? extractZipWindows(archivePath, tempDir)
      : spawnSync(invocation.command, invocation.args, {
          stdio: 'inherit',
          env: invocation.env
        });
  if (result.status !== 0) {
    throw new Error(
      `Failed to extract ${basename(archivePath)} using ${invocation.errorTool}. Install the required archive tool or extract it manually.`
    );
  }

  try {
    const binaryPath = findBinary(tempDir, binaryName, sourcePath);
    if (!binaryPath) {
      throw new Error(`Could not find ${binaryName} inside ${basename(archivePath)}.`);
    }

    copyArchiveNotices(tempDir, noticesDir);
    moveFile(binaryPath, destination);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function archivePathForAsset(targetDir, asset) {
  return join(targetDir, asset.archiveName ?? basename(asset.url));
}

async function downloadPlatform(platformKey, force) {
  const manifest = platforms[platformKey];
  if (!manifest) {
    throw new Error(`No binary manifest exists for ${platformKey}.`);
  }

  const targetDir = join(resourcesDir, platformKey);
  mkdirSync(targetDir, { recursive: true });
  const downloadedArchives = new Map();
  const cachePath = join(targetDir, '.downloads.json');
  const cachedDownloads = readDownloadCache(cachePath);
  const updateCache = (output, url) => {
    if (url) cachedDownloads[output] = url;
    else delete cachedDownloads[output];
    const temporaryPath = `${cachePath}.tmp`;
    writeFileSync(temporaryPath, `${JSON.stringify(cachedDownloads, null, 2)}\n`);
    renameSync(temporaryPath, cachePath);
  };

  const ytdlpPath = join(targetDir, manifest.ytDlp.output);
  if (isCachedBinary(ytdlpPath, manifest.ytDlp.url, cachedDownloads, force)) {
    console.log(`Using existing yt-dlp ${YTDLP_VERSION} for ${platformKey}`);
  } else {
    console.log(`Downloading yt-dlp ${YTDLP_VERSION} for ${platformKey}`);
    updateCache(manifest.ytDlp.output, null);
    const temporaryPath = `${ytdlpPath}.download`;
    await download(manifest.ytDlp.url, temporaryPath);
    moveFile(temporaryPath, ytdlpPath);
    updateCache(manifest.ytDlp.output, manifest.ytDlp.url);
  }
  await chmod(ytdlpPath, 0o755);

  const denoPath = join(targetDir, manifest.deno.output);
  if (isCachedBinary(denoPath, manifest.deno.url, cachedDownloads, force)) {
    console.log(`Using existing Deno ${DENO_VERSION} for ${platformKey}`);
  } else {
    console.log(`Downloading Deno ${DENO_VERSION} for ${platformKey}`);
    updateCache(manifest.deno.output, null);
    const archivePath = archivePathForAsset(targetDir, manifest.deno);
    if (!downloadedArchives.has(manifest.deno.url)) {
      await download(manifest.deno.url, archivePath, validateArchive);
      downloadedArchives.set(manifest.deno.url, archivePath);
    }
    await extractArchive(
      archivePath,
      manifest.deno.binary,
      denoPath,
      manifest.deno.sourcePath,
      join(targetDir, 'licenses', 'deno')
    );
    updateCache(manifest.deno.output, manifest.deno.url);
  }
  await chmod(denoPath, 0o755);

  for (const asset of manifest.ffmpeg) {
    const destination = join(targetDir, asset.binary);
    if (isCachedBinary(destination, asset.url, cachedDownloads, force)) {
      console.log(`Using existing ${asset.binary} for ${platformKey}`);
      await chmod(destination, 0o755);
      continue;
    }

    console.log(`Downloading ${asset.binary} for ${platformKey}`);
    updateCache(asset.binary, null);
    if (asset.direct) {
      await download(asset.url, destination);
    } else {
      const archivePath = archivePathForAsset(targetDir, asset);
      if (!downloadedArchives.has(asset.url)) {
        await download(asset.url, archivePath, validateArchive);
        downloadedArchives.set(asset.url, archivePath);
      }
      await extractArchive(
        archivePath,
        asset.binary,
        destination,
        asset.sourcePath,
        join(targetDir, 'licenses', 'ffmpeg')
      );
    }
    updateCache(asset.binary, asset.url);
    await chmod(destination, 0o755);
  }

  for (const archivePath of downloadedArchives.values()) {
    rmSync(archivePath, { force: true });
  }
}

export async function downloadRequestedPlatforms(args = process.argv.slice(2)) {
  const requestedPlatforms = resolveRequestedPlatforms(args);

  for (const platformKey of requestedPlatforms) {
    await downloadPlatform(platformKey, args.includes('--force'));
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
