import { app } from 'electron';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, type Stats } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  writeFile
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import versions from '../../shared/binaryVersions.json';
import type { EngineUpdateState } from '../../shared/engineUpdate';
import { captureProcess } from '../utils/process';
import type { BinaryService } from './binaryService';

const BUNDLED_VERSION = versions.ytDlp;
const RELEASE_API = 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest';
const MAX_ENGINE_BYTES = 128 * 1024 * 1024;
const VERSION = /^\d{4}\.(?:0[1-9]|1[0-2])\.(?:0[1-9]|[12]\d|3[01])$/;
const RELEASE_HOSTS = new Set([
  'https://release-assets.githubusercontent.com',
  'https://objects.githubusercontent.com',
  'https://github-releases.githubusercontent.com'
]);
const INSTALL_FOLDER = /^\d{4}\.\d{2}\.\d{2}-[a-zA-Z0-9]{6}$/;
const BINARY = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';

type Installation = { version: string; size: number; digest: string; folder: string };
type ActiveEngine = { path: string; version: string; stat: Stats };

export function engineAssetName(platform: NodeJS.Platform, arch: string): string {
  if (arch === 'x64' || arch === 'arm64') {
    if (platform === 'win32') return 'yt-dlp.exe';
    if (platform === 'darwin') return 'yt-dlp_macos';
    if (platform === 'linux') return arch === 'x64' ? 'yt-dlp_linux' : 'yt-dlp_linux_aarch64';
  }
  throw new Error('Downloader updates are unavailable on this platform.');
}

function validAsset(size: number, digest: string): boolean {
  return (
    Number.isSafeInteger(size) &&
    size > 0 &&
    size <= MAX_ENGINE_BYTES &&
    typeof digest === 'string' &&
    /^sha256:[a-f0-9]{64}$/.test(digest)
  );
}

async function latestRelease(shutdown: AbortSignal): Promise<{
  version: string;
  size: number;
  digest: string;
  url: string;
}> {
  const response = await fetch(RELEASE_API, {
    redirect: 'error',
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Cosmo-Downloader' },
    signal: AbortSignal.any([shutdown, AbortSignal.timeout(15_000)])
  });
  if (!response.ok) throw new Error(`Downloader update check failed (HTTP ${response.status}).`);
  const release = (await response.json()) as {
    tag_name: string;
    prerelease: boolean;
    draft: boolean;
    assets: { name: string; browser_download_url: string; size: number; digest: string }[];
  };
  const version = release.tag_name;
  if (
    release.draft !== false ||
    release.prerelease !== false ||
    typeof version !== 'string' ||
    !VERSION.test(version) ||
    !Array.isArray(release.assets)
  ) {
    throw new Error('Invalid stable yt-dlp release.');
  }
  const name = engineAssetName(process.platform, process.arch);
  const url = `https://github.com/yt-dlp/yt-dlp/releases/download/${version}/${name}`;
  const asset = release.assets.find((entry) => entry.name === name);
  if (!asset || asset.browser_download_url !== url || !validAsset(asset.size, asset.digest)) {
    throw new Error('No verifiable yt-dlp download was found for this platform.');
  }
  return { version, size: asset.size, digest: asset.digest, url };
}

async function* download(
  url: string,
  size: number,
  shutdown: AbortSignal
): AsyncGenerator<Uint8Array> {
  const signal = AbortSignal.any([shutdown, AbortSignal.timeout(120_000)]);
  let response = await fetch(url, { signal, redirect: 'manual' });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    const location = new URL(response.headers.get('location') ?? '', url);
    if (!RELEASE_HOSTS.has(location.origin)) throw new Error('Unexpected yt-dlp download host.');
    response = await fetch(location.href, { signal, redirect: 'error' });
  }
  if (!response.ok || !response.body)
    throw new Error(`Downloader update failed (HTTP ${response.status}).`);
  let remaining = size;
  for await (const chunk of response.body) {
    remaining -= chunk.byteLength;
    if (remaining < 0) throw new Error('The yt-dlp download exceeded the expected size.');
    yield chunk;
  }
  if (remaining !== 0) throw new Error('The yt-dlp download was incomplete.');
}

async function verify(path: string, install: Installation, signal: AbortSignal): Promise<void> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size !== install.size) throw new Error('Invalid yt-dlp file.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  if (`sha256:${hash.digest('hex')}` !== install.digest) {
    throw new Error('The yt-dlp download failed SHA-256 verification.');
  }
}

// Remove only files written by this updater. Leave unexpected directory contents alone.
async function discard(directory: string): Promise<void> {
  try {
    if (!(await lstat(directory)).isDirectory()) return;
    await rm(join(directory, BINARY), { force: true });
    await rm(join(directory, 'current.json'), { force: true });
    await rmdir(directory);
  } catch {
    // A process may still be using this version. Try again on the next launch.
  }
}

export class EngineUpdateService {
  private readonly directory = join(
    app.getPath('userData'),
    'engines',
    `${process.platform}-${process.arch}`
  );
  private readonly manifest = join(this.directory, 'current.json');
  private readonly shutdown = new AbortController();
  private active?: ActiveEngine;
  private pending?: Promise<EngineUpdateState>;
  readonly ready: Promise<void>;

  constructor(binaryService: BinaryService) {
    binaryService.setDownloaderResolver(() => this.selectedEngine()?.path);
    this.ready = this.restore();
  }

  get currentVersion(): string {
    return this.selectedEngine()?.version ?? BUNDLED_VERSION;
  }

  private selectedEngine(): ActiveEngine | undefined {
    if (!this.active) return undefined;
    try {
      const { path, stat } = this.active;
      const current = lstatSync(path);
      if (
        current.isFile() &&
        current.ino === stat.ino &&
        current.size === stat.size &&
        current.mtimeMs === stat.mtimeMs &&
        current.ctimeMs === stat.ctimeMs
      ) {
        return this.active;
      }
    } catch {
      // A removed or inaccessible update must not prevent bundled downloads.
    }
    this.active = undefined;
    return undefined;
  }

  private async restore(): Promise<void> {
    const { signal } = this.shutdown;
    try {
      const install = JSON.parse(
        await readFile(this.manifest, { encoding: 'utf8', signal })
      ) as Installation;
      if (
        typeof install.version !== 'string' ||
        !VERSION.test(install.version) ||
        typeof install.folder !== 'string' ||
        !INSTALL_FOLDER.test(install.folder) ||
        !install.folder.startsWith(install.version + '-') ||
        !validAsset(install.size, install.digest)
      ) {
        return;
      }
      const folder = join(this.directory, install.folder);
      if (install.version > BUNDLED_VERSION && (await lstat(folder)).isDirectory()) {
        const path = join(folder, BINARY);
        await verify(path, install, signal);
        const stat = await lstat(path);
        if (process.platform === 'win32' || (stat.mode & 0o100) !== 0) {
          this.active = { version: install.version, path, stat };
        }
      }
      // Only reclaim old versions on a fresh launch. Jobs started before an update keep their path.
      for (const name of await readdir(this.directory)) {
        if (signal.aborted) break;
        if (name !== install.folder && INSTALL_FOLDER.test(name)) {
          await discard(join(this.directory, name));
        }
      }
    } catch {
      // First run or damaged cache. The bundled binary remains available offline.
    }
  }

  async check(install = false): Promise<EngineUpdateState> {
    if (this.shutdown.signal.aborted) {
      return {
        status: 'error',
        currentVersion: this.currentVersion,
        error: 'Application is closing.'
      };
    }
    if (this.pending) {
      const result = await this.pending;
      return install && result.status === 'available' ? this.check(true) : result;
    }
    this.pending = this.runCheck(install).finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  async dispose(): Promise<void> {
    this.shutdown.abort();
    // A cancelled probe can still hold its executable open until child close.
    await Promise.allSettled([this.ready, this.pending]);
  }

  private async runCheck(install: boolean): Promise<EngineUpdateState> {
    const { signal } = this.shutdown;
    await this.ready;
    try {
      signal.throwIfAborted();
      const release = await latestRelease(signal);
      signal.throwIfAborted();
      const currentVersion = this.currentVersion;
      const latestVersion = release.version;
      if (latestVersion <= currentVersion)
        return { status: 'current', currentVersion, latestVersion };
      if (!install) return { status: 'available', currentVersion, latestVersion };

      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const folder = await mkdtemp(join(this.directory, latestVersion + '-'));
      try {
        const path = join(folder, BINARY);
        const record: Installation = {
          folder: basename(folder),
          version: latestVersion,
          size: release.size,
          digest: release.digest
        };
        await writeFile(path, download(release.url, release.size, signal), {
          flag: 'wx',
          mode: 0o600,
          signal
        });
        await verify(path, record, signal);
        if (process.platform !== 'win32') await chmod(path, 0o700);
        const probe = await captureProcess(path, ['--ignore-config', '--version'], {
          cwd: folder,
          signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)])
        });
        signal.throwIfAborted();
        if (probe.exitCode !== 0 || probe.stdout.trim() !== latestVersion) {
          throw new Error('The new yt-dlp version could not be started.');
        }
        const stat = await lstat(path);
        const temporary = join(folder, 'current.json');
        await writeFile(temporary, JSON.stringify(record), { flag: 'wx', mode: 0o600, signal });
        signal.throwIfAborted();
        await rename(temporary, this.manifest);
        this.active = { path, version: latestVersion, stat };
        return { status: 'updated', currentVersion: latestVersion, latestVersion };
      } catch (error) {
        await discard(folder);
        throw error;
      }
    } catch (error) {
      return {
        status: 'error',
        currentVersion: this.currentVersion,
        error: error instanceof Error ? error.message : 'Could not check for downloader updates.'
      };
    }
  }
}
