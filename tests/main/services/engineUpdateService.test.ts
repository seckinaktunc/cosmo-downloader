import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BinaryService } from '@main/services/binaryService';
import { engineAssetName, EngineUpdateService } from '@main/services/engineUpdateService';
import versions from '../../../src/shared/binaryVersions.json';
import { captureProcess } from '@main/utils/process';

let root: string;
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => root, getAppPath: () => root }
}));
vi.mock('@main/utils/process', () => ({ captureProcess: vi.fn() }));

const request = vi.fn<typeof fetch>();
const probe = vi.mocked(captureProcess);
const name = engineAssetName(process.platform, process.arch);
const suffix = process.platform === 'win32' ? '.exe' : '';
const platform = `${process.platform}-${process.arch}`;
const current = '2026.12.12';
const newer = '2099.01.01';
const payload = 'inert downloaded fixture';
let bundled: string;
let directory: string;
let binaries: BinaryService;
let engine: EngineUpdateService;

function release(version = newer): {
  draft: boolean;
  prerelease: boolean;
  tag_name: string;
  assets: { name: string; browser_download_url: string; size: number; digest: string }[];
} {
  return {
    draft: false,
    prerelease: false,
    tag_name: version,
    assets: [
      {
        name,
        browser_download_url: `https://github.com/yt-dlp/yt-dlp/releases/download/${version}/${name}`,
        size: Buffer.byteLength(payload),
        digest: 'sha256:' + createHash('sha256').update(payload).digest('hex')
      }
    ]
  };
}

function mockRelease(version = newer, bytes = payload): void {
  request
    .mockResolvedValueOnce(Response.json(release(version)))
    .mockResolvedValueOnce(new Response(bytes));
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'cosmo-engine-test-'));
  const resources = join(root, 'resources');
  vi.stubEnv('COSMO_DEV_RESOURCES', resources);
  const bin = join(resources, 'bin', platform);
  mkdirSync(bin, { recursive: true });
  for (const binary of ['yt-dlp', 'deno', 'ffmpeg'])
    writeFileSync(join(bin, binary + suffix), 'bundled fixture', { mode: 0o755 });
  bundled = join(bin, 'yt-dlp' + suffix);
  directory = join(root, 'engines', platform);
  vi.stubGlobal('fetch', request.mockReset());
  probe.mockReset().mockResolvedValue({ stdout: newer + '\n', stderr: '', exitCode: 0 });
  binaries = new BinaryService();
  engine = new EngineUpdateService(binaries);
  await engine.ready;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('yt-dlp updates', () => {
  it('uses the same versions and target assets as the binary download script', () => {
    expect(engine.currentVersion).toBe(versions.ytDlp);
    expect(engineAssetName('win32', 'x64')).toBe('yt-dlp.exe');
    expect(engineAssetName('win32', 'arm64')).toBe('yt-dlp.exe');
    expect(engineAssetName('darwin', 'arm64')).toBe('yt-dlp_macos');
    expect(engineAssetName('darwin', 'x64')).toBe('yt-dlp_macos');
    expect(engineAssetName('linux', 'arm64')).toBe('yt-dlp_linux_aarch64');
    expect(engineAssetName('linux', 'x64')).toBe('yt-dlp_linux');
    expect(() => engineAssetName('linux', 'ia32')).toThrow();
  });

  it.each([current, '2026.10.26'])(
    'never downgrades to %s or downloads a redundant release',
    async (version) => {
      request.mockResolvedValueOnce(Response.json(release(version)));
      expect(await engine.check(true)).toEqual({
        status: 'current',
        currentVersion: current,
        latestVersion: version
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(probe).not.toHaveBeenCalled();
      expect(binaries.getPaths().ytdlp).toBe(bundled);
    }
  );

  it('checks the official stable release without touching the installation', async () => {
    request.mockResolvedValueOnce(Response.json(release()));
    expect(await engine.check()).toEqual({
      status: 'available',
      currentVersion: current,
      latestVersion: newer
    });
    expect(request).toHaveBeenCalledWith(
      'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest',
      expect.objectContaining({ redirect: 'error' })
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(existsSync(directory)).toBe(false);
  });

  it('aborts a shared release request and blocks deferred and new installs at shutdown', async () => {
    request.mockImplementationOnce((_url, options) => {
      const signal = options!.signal!;
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const check = engine.check();
    const install = engine.check(true);
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    await engine.dispose();
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect((await check).status).toBe('error');
    expect((await install).status).toBe('error');
    expect((await engine.check(true)).status).toBe('error');
    expect(request).toHaveBeenCalledOnce();
    expect(existsSync(directory)).toBe(false);
  });

  it('cancels a redirected asset transfer and removes the unverified file', async () => {
    request
      .mockResolvedValueOnce(Response.json(release()))
      .mockResolvedValueOnce(Response.redirect('https://release-assets.githubusercontent.com/1'))
      .mockImplementationOnce((_url, options) => {
        const signal = options!.signal!;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(payload.slice(0, 4)));
            signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
          }
        });
        return Promise.resolve(new Response(body));
      });
    const install = engine.check(true);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    await engine.dispose();
    expect(request.mock.calls[2][1]?.signal?.aborted).toBe(true);
    expect((await install).status).toBe('error');
    expect(probe).not.toHaveBeenCalled();
    expect(readdirSync(directory)).toEqual([]);
  });

  it('waits for a cancelled probe to close and removes its staging folder before exiting', async () => {
    mockRelease();
    let close!: () => void;
    probe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          close = () => resolve({ stdout: newer, stderr: '', exitCode: 0 });
        })
    );
    const install = engine.check(true);
    await vi.waitFor(() => expect(probe).toHaveBeenCalledOnce());
    const stopped = vi.fn();
    const done = engine.dispose().then(stopped);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(probe.mock.calls[0][2]?.signal?.aborted).toBe(true);
    expect(stopped).not.toHaveBeenCalled();
    close();
    await done;
    expect((await install).status).toBe('error');
    expect(readdirSync(directory)).toEqual([]);
    expect(binaries.getPaths().ytdlp).toBe(bundled);
  });

  it('only follows redirects to the official release asset service over HTTPS', async () => {
    request
      .mockResolvedValueOnce(Response.json(release()))
      .mockResolvedValueOnce(Response.redirect('https://example.invalid/yt-dlp'));
    expect((await engine.check(true)).status).toBe('error');
    expect(request).toHaveBeenCalledTimes(2);
    expect(probe).not.toHaveBeenCalled();

    const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/1';
    request
      .mockResolvedValueOnce(Response.json(release()))
      .mockResolvedValueOnce(Response.redirect(cdn))
      .mockResolvedValueOnce(new Response(payload));
    expect((await engine.check(true)).status).toBe('updated');
    expect(request).toHaveBeenLastCalledWith(cdn, expect.objectContaining({ redirect: 'error' }));
  });

  it('shares concurrent checks, verifies the running version and restores it offline for the active profile', async () => {
    mockRelease();
    const [auto, manual] = await Promise.all([engine.check(true), engine.check()]);
    expect(auto).toEqual({ status: 'updated', currentVersion: newer, latestVersion: newer });
    expect(manual).toEqual(auto);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith(
      release().assets[0].browser_download_url,
      expect.anything()
    );
    const path = binaries.getPaths().ytdlp;
    expect(path.startsWith(directory)).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe(payload);
    expect(readFileSync(bundled, 'utf8')).toBe('bundled fixture');
    expect(probe).toHaveBeenCalledWith(path, ['--ignore-config', '--version'], expect.anything());
    const fresh = new BinaryService();
    expect(fresh.getPaths().ytdlp).toBe(bundled);
    const reopened = new EngineUpdateService(fresh);
    await reopened.ready;
    expect(reopened.currentVersion).toBe(newer);
    expect(fresh.getPaths().ytdlp).toBe(path);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('leaves active paths intact through upgrades, cleaning only obsolete installs on next launch', async () => {
    mockRelease();
    await engine.check(true);
    const previous = binaries.getPaths().ytdlp;
    const next = '2099.01.02';
    mockRelease(next);
    probe.mockResolvedValueOnce({ stdout: next, stderr: '', exitCode: 0 });
    expect((await engine.check(true)).status).toBe('updated');
    const latest = binaries.getPaths().ytdlp;
    expect(latest).not.toBe(previous);
    expect(existsSync(previous)).toBe(true);
    const unrelated = join(directory, 'keep.txt');
    writeFileSync(unrelated, 'unrelated');
    const restarted = new EngineUpdateService(binaries);
    await restarted.ready;
    expect(existsSync(previous)).toBe(false);
    expect(existsSync(unrelated)).toBe(true);
    expect(binaries.getPaths().ytdlp).toBe(latest);
  });

  it('refuses unexpected releases or assets before downloading anything', async () => {
    const good = release();
    const asset = good.assets[0];
    const invalid = [
      { ...good, prerelease: true },
      { ...good, draft: true },
      release('../v2'),
      { ...good, assets: [] },
      ...[
        { digest: null },
        { name: 'malformed' },
        { size: 0 },
        { size: 1e10 },
        { browser_download_url: 'https://example.invalid/yt-dlp' }
      ].map((change) => ({ ...good, assets: [{ ...asset, ...change }] }))
    ];
    for (const candidate of invalid) {
      request.mockResolvedValueOnce(Response.json(candidate));
      expect((await engine.check(true)).status).toBe('error');
    }
    expect(request).toHaveBeenCalledTimes(invalid.length);
    expect(probe).not.toHaveBeenCalled();
    expect(existsSync(directory)).toBe(false);
  });

  it.each([payload.slice(1), payload + '!', payload.toUpperCase()])(
    'rejects damaged bytes before starting any program',
    async (bytes) => {
      mockRelease(newer, bytes);
      expect(await engine.check(true)).toMatchObject({ status: 'error', currentVersion: current });
      expect(probe).not.toHaveBeenCalled();
      expect(readdirSync(directory)).toEqual([]);
      expect(binaries.getPaths().ytdlp).toBe(bundled);
    }
  );

  it('preserves a working update when the next binary fails its compatibility check', async () => {
    mockRelease();
    await engine.check(true);
    const path = binaries.getPaths().ytdlp;
    mockRelease('2099.01.02');
    expect(await engine.check(true)).toMatchObject({ status: 'error', currentVersion: newer });
    expect(binaries.getPaths().ytdlp).toBe(path);
    const restarted = new EngineUpdateService(binaries);
    await restarted.ready;
    expect(restarted.currentVersion).toBe(newer);
  });

  it('falls back to bundled files when an update is changed after install or fails revalidation', async () => {
    mockRelease();
    await engine.check(true);
    const file = binaries.getPaths().ytdlp;
    writeFileSync(file, 'changed');
    expect(binaries.getPaths().ytdlp).toBe(bundled);
    writeFileSync(file, payload.toUpperCase());
    const fresh = new EngineUpdateService(binaries);
    await fresh.ready;
    expect(fresh.currentVersion).toBe(current);
    expect(binaries.getPaths().ytdlp).toBe(bundled);
  });

  it('handles a network failure without disabling further checks', async () => {
    request.mockRejectedValueOnce(new Error('offline'));
    expect(await engine.check(true)).toEqual({
      status: 'error',
      currentVersion: current,
      error: 'offline'
    });
    request.mockResolvedValueOnce(Response.json(release()));
    expect((await engine.check()).status).toBe('available');
  });
});
