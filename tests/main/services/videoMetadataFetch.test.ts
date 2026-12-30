import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS } from '@shared/ipc';
import type { AppSettings } from '@shared/types';
import { VideoMetadataService } from '@main/services/videoMetadataService';
import { VideoMetadataCoordinator } from '@main/services/videoMetadataCoordinator';
import { copyDownloadLog, readDownloadLogTail } from '@main/services/logService';
import { readLogPage } from '../../../src/renderer/src/lib/logPages';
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
  it('copies a large flat playlist intact and reports oversized output without parsing a partial list', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-playlist-budget-'));
    tempDirs.push(directory);
    const service = new VideoMetadataService(
      { getPaths: () => ({ ytdlp: 'fixture', deno: 'deno' }) } as never,
      directory
    );
    const actual =
      await vi.importActual<typeof import('@main/utils/process')>('@main/utils/process');
    const playlist = 'https://example.test/playlist';
    function run(script: string): void {
      vi.mocked(captureProcess).mockImplementationOnce((_cmd, _args, options) =>
        actual.captureProcess(process.execPath, ['-e', script], options)
      );
    }
    run(`
      const entries = Array.from({length: 10000},(_,i)=>({
        _type:'url', ie_key:'Youtube', id:String(i).padStart(11,'0'),
        url:'https://example.test/watch?v='+i,title:'音楽 örnek 🎧 '+i, duration:195,
        channel:'A local artist', channel_id:'channel123', uploader:'Another artist',
        description:'Description text '.repeat(12),
        thumbnails:[120,240,320,480,640,720].map(width=>({
          url:'https://example.test/i/'+i+'/thumbnail.jpg?width='+width,
          width,height:Math.round(width*9/16)
        })), playlist_index:i+1
      }));
      process.stdout.write(JSON.stringify({_type:'playlist',title:'Archive',entries}));
    `);
    const large = await service.fetch('large', playlist, settings);
    if (!large.ok) throw Error(large.error.message);
    expect(large.data.playlist?.entries).toHaveLength(10000);
    expect(large.data.playlist?.entries.at(-1)?.title).toBe('音楽 örnek 🎧 9999');
    expect(vi.mocked(captureProcess).mock.calls[0][2]).toMatchObject({
      maxStdoutBytes: 16 * 1024 * 1024,
      stderrTailBytes: 256 * 1024
    });
    run(
      "process.stdout.write('x'.repeat(16 * 1024 * 1024 + 1)); setTimeout(()=>process.exit(1),15000)"
    );
    const tooLarge = await service.fetch('oversize', playlist, settings);
    expect(tooLarge).toMatchObject({
      ok: false,
      error: { code: 'PROCESS_FAILED', message: expect.stringContaining('size limit') }
    });
    expect(readFileSync(join(directory, 'oversize.log'), 'utf8')).toContain('size limit');
  }, 10000);

  it('does not echo rejected JSON fragments to error messages or diagnostics', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-fetch-'));
    tempDirs.push(directory);
    const service = new VideoMetadataService(
      { getPaths: () => ({ ytdlp: 'fixture', deno: 'deno' }) } as never,
      directory
    );
    vi.mocked(captureProcess).mockResolvedValueOnce({
      stdout: 'PRIVATE_JSON',
      stderr: '',
      exitCode: 0
    });
    const result = await service.fetch('bad-json', 'https://example.test/item', settings);
    expect(result).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
    const content = readFileSync(join(directory, 'bad-json.log'), 'utf8');
    expect(JSON.stringify([result, send.mock.calls, content])).not.toContain('PRIVATE');
  });

  it('scopes cache hits, forced refresh and subprocess arguments to current browser consent', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-fetch-'));
    tempDirs.push(directory);
    const service = new VideoMetadataService(
      {
        getPaths: () => ({ ytdlp: 'fixture', deno: 'deno' })
      } as never,
      directory
    );
    const current: AppSettings = { ...settings, cookiesBrowser: 'firefox' };
    const coordinator = new VideoMetadataCoordinator(service, () => current, directory);
    const request = { url: 'https://example.test/item', settings: { ...current } };
    vi.mocked(captureProcess).mockResolvedValue({
      stdout: '{"title":"Result","formats":[]}',
      stderr: '',
      exitCode: 0
    });
    try {
      await coordinator.fetch({ ...request, requestId: 'approved' });
      expect((await coordinator.fetch({ ...request, requestId: 'hit' })).source).toBe(
        'prefetch_cache'
      );
      current.cookiesBrowser = 'chrome';
      expect((await coordinator.fetch({ ...request, requestId: 'changed' })).source).toBe('fresh');
      await coordinator.fetch({ ...request, requestId: 'refresh', forceRefresh: true });
      await coordinator.fetch({ ...request, requestId: 'new', settings: current });
      current.cookiesBrowser = 'none';
      await coordinator.fetch({ ...request, requestId: 'disabled', forceRefresh: true });
      const calls = vi
        .mocked(captureProcess)
        .mock.calls.map(([, args]) =>
          args.flatMap((arg, i) => (arg === '--cookies-from-browser' ? [args[i + 1]] : []))
        );
      expect(calls).toEqual([['firefox'], [], [], ['chrome'], []]);
    } finally {
      await coordinator.dispose();
    }
  });

  it.each([0, 1])(
    'filters split secrets before disk, log IPC, renderer and copy (exit %i)',
    async (exitCode) => {
      const directory = mkdtempSync(join(tmpdir(), 'cosmo-fetch-'));
      tempDirs.push(directory);
      const service = new VideoMetadataService(
        {
          getPaths: () => ({ ytdlp: 'fixture', deno: 'deno' })
        } as never,
        directory
      );
      const chunks = [
        'Status https:/',
        '/example.test/PRIVATE_SIGNED?x=1\r',
        '\nC:\\用戶\\PRIVATE_PATH\nAutho',
        'rization: PRIVATE_HEADER\n',
        'ü'.repeat(300000),
        'PRIVATE_END\n'
      ];
      vi.mocked(captureProcess).mockImplementationOnce(async (_cmd, _args, opts) => {
        for (const chunk of chunks) opts?.onStderr?.(chunk);
        return {
          stdout: '{"title":"PRIVATE_METADATA","formats":[]}',
          stderr: chunks.join(''),
          exitCode
        };
      });
      const result = await service.fetch('safe-log', 'https://example.test/video', settings);
      if (!exitCode)
        expect(result).toMatchObject({ ok: true, data: { title: 'PRIVATE_METADATA' } });
      else {
        expect(result.ok).toBe(false);
        expect(JSON.stringify(result)).not.toContain('PRIVATE_');
      }
      const logPath = join(directory, 'safe-log.log');
      const disk = readFileSync(logPath, 'utf8');
      const events = send.mock.calls.filter(([channel]) => channel === IPC_CHANNELS.logs.append);
      expect(events.length).toBeGreaterThan(0);
      const page = await readDownloadLogTail(directory, { logPath, before: null });
      if (!page.ok) throw new Error(page.error.message);
      const copy = vi.fn();
      expect((await copyDownloadLog(directory, { logPath }, copy)).ok).toBe(true);
      expect(copy).toHaveBeenCalledExactlyOnceWith(disk);
      for (const output of [disk, JSON.stringify(events), JSON.stringify(readLogPage(page.data))]) {
        expect(output).not.toContain('PRIVATE_');
        expect(output).toContain('[URL]');
        expect(output).toContain('[oversize log row omitted]');
      }
    }
  );

  it('fetches flat playlists without switching mixed video links to playlist mode', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-playlist-'));
    tempDirs.push(directory);
    const binary = { getPaths: () => ({ ytdlp: '/bin/yt-dlp', deno: '/bin/deno' }) } as never;
    const playlist = 'https://youtube.com/playlist?list=list';
    const mixed = 'https://youtube.com/watch?v=abcdefghijk&list=list';
    const service = new VideoMetadataService(binary, directory);
    expect(
      await service.fetch('channel', 'https://www.youtube.com/@example', settings)
    ).toMatchObject({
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
    const collection = await service.fetch('whole', playlist, settings);
    expect(collection).toMatchObject({
      ok: true,
      data: { title: 'All', playlist: { entries: [{ url: mixed }] } }
    });
    expect(readFileSync(join(directory, 'whole.log'), 'utf8')).toContain('Fetch completed');
    const single = await service.fetch('mixed', mixed, settings);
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

    const coordinator = new VideoMetadataCoordinator(service, () => settings, directory);
    const { result } = await coordinator.fetch({
      requestId: 'request-1',
      url: 'https://example.com/video',
      settings
    });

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
        '--flat-playlist',
        '--encoding',
        'utf-8',
        'https://example.com/video'
      ],
      expect.objectContaining({
        onStderr: expect.any(Function)
      })
    );
    const logPath = join(directory, 'request-1.log');
    const logContent = readFileSync(logPath, 'utf8');
    expect(logContent).toContain('Fetch started');
    expect(logContent).not.toContain('https://example.com/video');
    expect(logContent).toContain('[youtube] Downloading webpage');
    expect(logContent).not.toContain('"title":"Video"');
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

    const coordinator = new VideoMetadataCoordinator(service, () => settings, directory);
    const { result } = await coordinator.fetch({
      requestId: 'request-2',
      url: 'https://example.com/video',
      settings
    });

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
        '--flat-playlist',
        '--encoding',
        'utf-8',
        '--cookies-from-browser',
        'safari',
        'https://example.com/video'
      ],
      expect.any(Object)
    );
  });
});
