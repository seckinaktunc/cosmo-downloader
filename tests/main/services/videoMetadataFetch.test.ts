import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS } from '@shared/ipc';
import type { AppSettings } from '@shared/types';
import { VideoMetadataService } from '@main/services/videoMetadataService';
import { captureProcess } from '@main/utils/process';

const send = vi.fn();

vi.mock('electron', () => ({
  app: {
    getPath: () => ''
  },
  webContents: {
    getAllWebContents: () => [
      {
        isDestroyed: () => false,
        send
      }
    ]
  }
}));

vi.mock('@main/utils/process', () => ({
  captureProcess: vi.fn()
}));

const settings: AppSettings = {
  hardwareAcceleration: true,
  automaticUpdates: true,
  createFolderPerDownload: false,
  defaultDownloadLocation: '/downloads',
  lastDownloadDirectory: '/downloads',
  interfaceLanguage: 'en_US',
  cookiesBrowser: 'none',
  alwaysOnTop: false,
  compactMode: false,
  clipboardPrefetchEnabled: true,
  cacheLimitMb: 50,
  historyLimitItems: 500,
  preferencesSectionsExpanded: {
    general: true,
    metadata: true
  }
};

const tempDirs: string[] = [];

afterEach(() => {
  send.mockReset();
  vi.clearAllMocks();
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

describe('VideoMetadataService fetch logging', () => {
  it('fetches flat playlists in V2 without switching mixed video links to playlist mode', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-playlist-'));
    tempDirs.push(directory);
    const binary = { getPaths: () => ({ ytdlp: '/bin/yt-dlp', deno: '/bin/deno' }) } as never;
    const playlist = 'https://youtube.com/playlist?list=list';
    const mixed = 'https://youtube.com/watch?v=abcdefghijk&list=list';
    const v2 = new VideoMetadataService(binary, directory, true);
    const v1 = new VideoMetadataService(binary, directory);
    expect(await v1.fetch('old', playlist, settings)).toMatchObject({ ok: false });
    expect(await v2.fetch('channel', 'https://www.youtube.com/@example', settings)).toMatchObject({
      ok: false
    });
    expect(captureProcess).not.toHaveBeenCalled();
    vi.mocked(captureProcess)
      .mockResolvedValueOnce({
        exitCode: 0,
        stderr: '',
        stdout: JSON.stringify({ _type: 'playlist', title: 'All', entries: [{ url: mixed }] })
      })
      .mockResolvedValueOnce({
        exitCode: 0,
        stderr: '',
        stdout: JSON.stringify({ title: 'Only one', formats: [] })
      });
    const collection = await v2.fetch('whole', playlist, settings);
    expect(collection).toMatchObject({
      ok: true,
      data: { title: 'All', playlist: { entries: [{ url: mixed }] } }
    });
    expect(readFileSync(join(directory, 'whole.log'), 'utf8')).toContain('Fetch completed');
    const single = await v2.fetch('mixed', mixed, settings);
    expect(single).toMatchObject({ ok: true, data: { title: 'Only one' } });
    expect(vi.mocked(captureProcess).mock.calls[0][1]).toContain('--flat-playlist');
    expect(vi.mocked(captureProcess).mock.calls[1][1]).toContain('--no-playlist');
    expect(captureProcess).toHaveBeenCalledTimes(2);
  });

  it('writes successful fetch logs and emits lifecycle events', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-fetch-'));
    tempDirs.push(directory);
    vi.mocked(captureProcess).mockImplementationOnce(async (_command, _args, options) => {
      options?.onStderr?.('[youtube] Downloading webpage\n');
      options?.onStdout?.('{"title":"Video","formats":[]}\n');
      return {
        stdout: '{"title":"Video","formats":[]}',
        stderr: '[youtube] Downloading webpage\n',
        exitCode: 0
      };
    });

    const service = new VideoMetadataService(
      {
        getPaths: () => ({ ytdlp: '/bin/yt-dlp', deno: '/bin/deno' })
      } as never,
      directory
    );

    const result = await service.fetch('request-1', 'https://example.com/video', settings);

    expect(result.ok).toBe(true);
    expect(captureProcess).toHaveBeenCalledWith(
      '/bin/yt-dlp',
      [
        '--ignore-config',
        '--no-js-runtimes',
        '--js-runtimes',
        'deno:/bin/deno',
        '--dump-single-json',
        '--skip-download',
        '--no-playlist',
        'https://example.com/video'
      ],
      expect.objectContaining({
        onStdout: expect.any(Function),
        onStderr: expect.any(Function)
      })
    );
    const logPath = join(directory, 'request-1.log');
    const logContent = readFileSync(logPath, 'utf8');
    expect(logContent).toContain('Fetch started');
    expect(logContent).toContain('https://example.com/video');
    expect(logContent).toContain('[youtube] Downloading webpage');
    expect(logContent).toContain('"title":"Video"');
    expect(send).toHaveBeenCalledWith(
      IPC_CHANNELS.video.fetchLifecycle,
      expect.objectContaining({ requestId: 'request-1', state: 'started', logPath })
    );
    expect(send).toHaveBeenCalledWith(
      IPC_CHANNELS.video.fetchLifecycle,
      expect.objectContaining({ requestId: 'request-1', state: 'succeeded', logPath })
    );
    expect(send).toHaveBeenCalledWith(
      IPC_CHANNELS.logs.append,
      expect.objectContaining({ logPath })
    );
  });

  it('writes failed fetch logs and returns the extractor stderr in details', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-fetch-'));
    tempDirs.push(directory);
    vi.mocked(captureProcess).mockImplementationOnce(async (_command, _args, options) => {
      options?.onStderr?.("ERROR: Sign in to confirm you're not a bot.\n");
      return {
        stdout: '',
        stderr: "ERROR: Sign in to confirm you're not a bot.\n",
        exitCode: 1
      };
    });

    const service = new VideoMetadataService(
      {
        getPaths: () => ({ ytdlp: '/bin/yt-dlp', deno: '/bin/deno' })
      } as never,
      directory
    );

    const result = await service.fetch('request-2', 'https://example.com/video', settings);

    expect(result.ok).toBe(false);
    if (result.ok) {
      throw new Error('Expected fetch to fail.');
    }

    const logPath = join(directory, 'request-2.log');
    const logContent = readFileSync(logPath, 'utf8');
    expect(logContent).toContain('Fetch failed with exit code 1');
    expect(logContent).toContain('not a bot');
    expect(result.error.details).toBe("ERROR: Sign in to confirm you're not a bot.");
    expect(send).toHaveBeenCalledWith(
      IPC_CHANNELS.video.fetchLifecycle,
      expect.objectContaining({ requestId: 'request-2', state: 'failed', logPath })
    );
  });

  it('still isolates fetches from external yt-dlp config when cookies are enabled', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-fetch-'));
    tempDirs.push(directory);
    vi.mocked(captureProcess).mockResolvedValueOnce({
      stdout: '{"title":"Video","formats":[]}',
      stderr: '',
      exitCode: 0
    });

    const service = new VideoMetadataService(
      {
        getPaths: () => ({ ytdlp: '/bin/yt-dlp', deno: '/bin/deno' })
      } as never,
      directory
    );

    await service.fetch('request-3', 'https://example.com/video', {
      ...settings,
      cookiesBrowser: 'safari'
    });

    expect(captureProcess).toHaveBeenCalledWith(
      '/bin/yt-dlp',
      [
        '--ignore-config',
        '--no-js-runtimes',
        '--js-runtimes',
        'deno:/bin/deno',
        '--dump-single-json',
        '--skip-download',
        '--no-playlist',
        '--cookies-from-browser',
        'safari',
        'https://example.com/video'
      ],
      expect.any(Object)
    );
  });
});
