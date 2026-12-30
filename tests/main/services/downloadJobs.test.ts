import { EventEmitter } from 'events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { PassThrough } from 'stream';
import { Notification, shell, type WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadStartRequest } from '@shared/types';
import type { BinaryService } from '@main/services/binaryService';
import { DownloadService } from '@main/services/downloadService';
import { captureProcess, killProcessTree, spawnProcess } from '@main/utils/process';
import { IPC_CHANNELS } from '@shared/ipc';

const shown = vi.hoisted(() => vi.fn());
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    app: { getPath: () => directory },
    Notification: class extends EventEmitter {
      static isSupported = vi.fn(() => false);
      show(): void {
        shown(this);
      }
    },
    shell: { showItemInFolder: vi.fn() },
    webContents: { getAllWebContents: () => [] }
  };
});

vi.mock('@main/utils/process', () => ({
  spawnProcess: vi.fn(),
  captureProcess: vi.fn(),
  killProcessTree: vi.fn()
}));

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(
    readonly cwd: string,
    readonly args: string[]
  ) {
    super();
  }
  finish(name = 'source.mp4', content = 'video'): void {
    writeFileSync(join(this.cwd, name), content);
    if (name.startsWith('source.')) {
      this.stdout.write('cosmo-out');
      this.stdout.write('put|' + JSON.stringify(join(this.cwd, name)) + '\n');
    }
    this.emit('close', 0);
  }
}

let directory: string;
let service: DownloadService;
const jobs: FakeChild[] = [];
const sender = { send: vi.fn(), isDestroyed: () => false } as unknown as WebContents;
const binaries = {
  getPaths: () => ({ ytdlp: 'yt-dlp', deno: 'deno', ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' })
} as BinaryService;

function request(): DownloadStartRequest {
  return {
    metadata: {
      requestId: 'one',
      title: 'One',
      uploader: 'Sample',
      url: 'https://example.test/one',
      formats: [],
      containers: [],
      videoCodecs: [],
      audioCodecs: [],
      fpsOptions: []
    },
    settings: { ...createDefaultSettings(directory), fileNameTemplate: '{uploader} - {title}' },
    exportSettings: { ...DEFAULT_EXPORT_SETTINGS }
  };
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cosmo-jobs-'));
  service = new DownloadService(binaries);
  vi.mocked(captureProcess).mockResolvedValue({
    stdout: JSON.stringify({
      streams: [
        { codec_type: 'video', codec_name: 'h264' },
        { codec_type: 'audio', codec_name: 'aac' }
      ],
      format: { format_name: 'mov,mp4' }
    }),
    stderr: '',
    exitCode: 0
  });
  vi.mocked(spawnProcess).mockImplementation((_command, args, options) => {
    const child = new FakeChild(options!.cwd!, args);
    jobs.push(child);
    return child as unknown as ReturnType<typeof spawnProcess>;
  });
});

afterEach(() => {
  vi.clearAllMocks();
  jobs.length = 0;
  rmSync(directory, { recursive: true, force: true });
});

describe('independent download jobs', () => {
  it('routes progress and cancellation to the originating process', async () => {
    const first = vi.fn(),
      second = vi.fn();
    const one = service.start(sender, request(), { queueItemId: 'one', onProgress: first });
    const two = service.start(sender, request(), { queueItemId: 'two', onProgress: second });
    expect(await service.start(sender, request())).toMatchObject({
      ok: false,
      error: { code: 'BUSY' }
    });
    jobs[0].stdout.write('cosmo-download|33%|4MiB/s|');
    jobs[0].stderr.write('another log message\n');
    jobs[0].stdout.write('00:02|33|100\n');
    expect(first).toHaveBeenLastCalledWith(expect.objectContaining({ percentage: 33 }));
    expect(second).toHaveBeenLastCalledWith(expect.objectContaining({ percentage: 0 }));
    service.cancel('two');
    expect(killProcessTree).toHaveBeenCalledExactlyOnceWith(jobs[1]);
    jobs[1].emit('close', 1);
    expect(await two).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(service.isActive()).toBe(true);
    jobs[0].finish();
    expect(await one).toMatchObject({ ok: true, data: { stage: 'completed' } });
    expect(sender.send).not.toHaveBeenCalled();
    expect(service.isActive()).toBe(false);
  });

  it('reveals the published file from a standalone notification after a name collision', async () => {
    vi.mocked(Notification.isSupported).mockReturnValueOnce(true);
    const input = request();
    input.outputPath = join(directory, 'Existing, sample.mp4');
    writeFileSync(input.outputPath, 'original');
    const task = service.start(sender, input);
    jobs[0].finish();
    const outputPath = join(directory, 'Existing, sample (1).mp4');
    expect(await task).toMatchObject({ ok: true, data: { outputPath } });
    expect(readFileSync(outputPath, 'utf8')).toBe('video');
    expect(shown).toHaveBeenCalledOnce();
    const notification = shown.mock.calls[0][0];
    notification.emit('close', { reason: 'timedOut' });
    expect(shell.showItemInFolder).not.toHaveBeenCalled();
    notification.emit('click');
    notification.emit('click');
    expect(shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(outputPath);
  });

  it('sends a standalone progress event only once to the original renderer', async () => {
    const task = service.start(sender, request());
    jobs[0].stdout.write('cosmo-download|30%|4MiB/s|00:02|30|100\n');
    jobs[0].finish();
    expect((await task).ok).toBe(true);
    expect(sender.send).toHaveBeenCalledTimes(3);
    expect(sender.send).toHaveBeenNthCalledWith(
      2,
      IPC_CHANNELS.download.progress,
      expect.objectContaining({ percentage: 30 })
    );
  });

  it.each([undefined, 'queued'])(
    'drains %s downloads and rejects new work after shutdown',
    async (id) => {
      const task = service.start(sender, request(), { queueItemId: id });
      let closed = false;
      const shutdown = service.cancelAndWait().then(() => {
        closed = true;
      });
      expect(await service.start(sender, request(), { queueItemId: 'late' })).toMatchObject({
        ok: false,
        error: { code: 'CANCELLED' }
      });
      expect(closed).toBe(false);
      expect(killProcessTree).toHaveBeenCalledExactlyOnceWith(jobs[0]);
      jobs[0].emit('close', 1);
      await shutdown;
      expect(await task).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
      expect(existsSync(jobs[0].cwd)).toBe(false);
      expect(service.isActive()).toBe(false);
      expect((await service.start(sender, request())).ok).toBe(false);
    }
  );

  it('aborts an in-flight probe and prevents publication after cancellation', async () => {
    vi.mocked(captureProcess).mockImplementationOnce(
      (_command, _args, opts) =>
        new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    const task = service.start(sender, request());
    jobs[0].finish();
    await vi.waitFor(() => expect(captureProcess).toHaveBeenCalled());
    service.cancel();
    expect(await task).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(existsSync(join(directory, 'Sample - One.mp4'))).toBe(false);
  });

  it('stages beside the destination and ignores larger leftover files even if logging is unavailable', async () => {
    writeFileSync(join(directory, 'logs'), 'not a directory');
    const destination = join(directory, 'other %folder', 'media.mp4');
    const task = service.start(sender, { ...request(), outputPath: destination });
    expect(dirname(jobs[0].cwd)).toBe(dirname(destination));
    writeFileSync(join(jobs[0].cwd, 'source.mkv'), 'this is a larger leftover');
    jobs[0].finish();
    expect((await task).ok).toBe(true);
    expect(readFileSync(destination, 'utf8')).toBe('video');
    expect(existsSync(jobs[0].cwd)).toBe(false);
  });

  it('returns a failure result if destination setup fails before spawning', async () => {
    const parent = join(directory, 'not-a-directory');
    writeFileSync(parent, 'existing');
    const result = await service.start(sender, {
      ...request(),
      outputPath: join(parent, 'out.mp4')
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
    expect(readFileSync(parent, 'utf8')).toBe('existing');
    expect(service.isActive()).toBe(false);
    expect(jobs).toHaveLength(0);
  });

  it('does not publish an unexpected file on a zero exit without after_move', async () => {
    const task = service.start(sender, request());
    jobs[0].finish('unrelated.mp4');
    expect(await task).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
    expect(captureProcess).not.toHaveBeenCalled();
  });

  it('does not publish an empty finalized file', async () => {
    const task = service.start(sender, request());
    jobs[0].finish('source.mp4', '');
    expect(await task).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
    expect(captureProcess).not.toHaveBeenCalled();
  });

  it('redacts private transfer URLs before sharing errors with queue and history', async () => {
    const onProgress = vi.fn();
    const task = service.start(sender, request(), { onProgress });
    jobs[0].stderr.write('ERROR: HTTP 403 for https://example.test/video?signature=sample\n');
    jobs[0].emit('close', 1);
    const result = await task;
    expect(result).toMatchObject({ ok: false, error: { message: 'ERROR: HTTP 403 for [URL]' } });
    expect(onProgress.mock.lastCall?.[0]).toMatchObject({
      stage: 'failed',
      message: 'ERROR: HTTP 403 for [URL]'
    });
  });

  it('publishes with the current format despite a stale saved path suffix', async () => {
    const req = request();
    req.exportSettings.savePath = join(directory, 'saved.mkv');
    const task = service.start(sender, req);
    jobs[0].finish();
    expect(await task).toMatchObject({
      ok: true,
      data: { outputPath: join(directory, 'saved.mp4') }
    });
    expect(existsSync(req.exportSettings.savePath)).toBe(false);
  });

  it('preserves both files if concurrent jobs target the same name', async () => {
    const one = service.start(sender, request(), { queueItemId: 'one' });
    const two = service.start(sender, request(), { queueItemId: 'two' });
    jobs[1].finish('source.mp4', 'second');
    jobs[0].finish('source.mp4', 'first');
    expect((await Promise.all([one, two])).every((result) => result.ok)).toBe(true);
    expect(readFileSync(join(directory, 'Sample - One.mp4'), 'utf8')).toBe('second');
    expect(readFileSync(join(directory, 'Sample - One (1).mp4'), 'utf8')).toBe('first');
  });

  it('falls back to software encoding without repeating the download', async () => {
    const input = request();
    input.settings.gpuVideoEncoding = 'nvenc';
    input.exportSettings.videoBitrate = 8;
    input.metadata.duration = 100;
    const onProgress = vi.fn();
    const result = service.start(sender, input, { onProgress });
    jobs[0].stdout.write('cosmo-download|100%|NA|NA|100|100\n');
    jobs[0].finish();
    await vi.waitFor(() => expect(jobs).toHaveLength(2));
    expect(onProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ stage: 'processing', percentage: 0 })
    );
    jobs[1].stdout.write('out_time_ms=56000000\nprogress=continue\n');
    expect(onProgress.mock.lastCall?.[0].percentage).toBeCloseTo(56);
    expect(jobs[1].args).toContain('h264_nvenc');
    jobs[1].stderr.write('No compatible device found\n');
    jobs[1].emit('close', 1);
    await vi.waitFor(() => expect(jobs).toHaveLength(3));
    expect(jobs[2].args).toContain('libx264');
    expect(jobs[2].args).not.toContain('-hwaccel');
    jobs[2].stdout.write('out_time_ms=55000000\nprogress=continue\n');
    expect(onProgress.mock.lastCall?.[0].percentage).toBeCloseTo(56);
    jobs[2].finish('processed.mp4');
    expect(await result).toMatchObject({ ok: true, data: { stage: 'completed' } });
  });
});
